import {
	type AskUserAnswer,
	type AskUserQuestion,
	type ExtensionDialogKind,
	type ExtensionDialogRequest,
	type ExtensionDialogResolved,
	type ExtensionDialogRespond,
	normalizeAskUserAnswers,
} from "@percho/shared";

/** 请求分发回调（PiBackend 注入 → IPC → renderer 停靠槽），仿 PermissionGate responder */
export type ExtensionDialogResponder = (req: ExtensionDialogRequest) => void;
/** 结算回调（PiBackend 注入 → IPC resolved 事件，renderer 撤卡；应答/超时/中止/关闭都广播） */
export type ExtensionDialogResolvedListener = (result: ExtensionDialogResolved) => void;

/** ask 的业务字段（kind 由方法参数给出；title 插件原文，宿主不改写） */
export interface ExtensionDialogFields {
	title: string;
	message?: string;
	options?: string[];
	placeholder?: string;
	prefill?: string;
	questions?: AskUserQuestion[];
}

/** 对齐 SDK ExtensionUIDialogOptions（types.d.ts）；blockedKind 仅为提示（SDK 1.7.0 新增），不影响结算语义 */
export interface ExtensionDialogOpts {
	signal?: AbortSignal;
	timeout?: number;
	blockedKind?: string;
}

type DialogValue = string | boolean | AskUserAnswer[] | undefined;

/** 各 kind 的契约取消值（spec D3 诚实取消：永不伪造「第一项/空串」当用户输入） */
const CANCEL_VALUE: Record<ExtensionDialogKind, DialogValue> = {
	select: undefined,
	input: undefined,
	editor: undefined,
	confirm: false,
	questions: undefined,
};

/** askQuestions 的结算结果：作答 / 用户关闭卡片（agent 自主继续）/ 工具中止或会话关闭 */
export type AskQuestionsResult =
	| { status: "answered"; answers: AskUserAnswer[] }
	| { status: "dismissed" }
	| { status: "cancelled" };

interface PendingEntry {
	request: ExtensionDialogRequest;
	resolve: (result: { value: DialogValue; reason: ExtensionDialogResolved["reason"] }) => void;
	timer: ReturnType<typeof setTimeout> | undefined;
	signal: AbortSignal | undefined;
	onAbort: (() => void) | undefined;
	/** 幂等闸：应答/超时/abort/关闭竞态只取第一个 */
	settled: boolean;
}

/**
 * 扩展对话框宿主：每会话一个（与 PermissionGate 平行）。职责：
 * - ask() 注册 pending（分配 dlg-<sessionId>-<n>）并 dispatch 请求事件；
 * - timeout 起定时器、signal 监听 abort，到点/中止自动按取消值结算（D4：裁决在 backend）；
 * - respond() 用户应答结算；dispose() 会话关闭兜底（防扩展 Promise 悬挂卡死 agent）。
 * 纯逻辑、零 Electron 依赖；回调注入。
 */
export class ExtensionDialogHost {
	private readonly pending = new Map<string, PendingEntry>();
	private sessionId = "";
	private seq = 0;

	constructor(
		private readonly listeners: {
			onRequest: ExtensionDialogResponder;
			onResolved: ExtensionDialogResolvedListener;
		},
	) {}

	/** 会话创建后才能确定 sessionId，创建后绑定（仿 gate.bindSession 两步构造） */
	bind(sessionId: string): void {
		this.sessionId = sessionId;
	}

	/** 实现 ctx.ui.select/confirm/input/editor 的统一入口；取消值按 kind 契约 */
	ask(
		kind: ExtensionDialogKind,
		fields: ExtensionDialogFields,
		opts?: ExtensionDialogOpts,
	): Promise<string | boolean | undefined> {
		return this.open(kind, fields, opts).then(({ value }) =>
			typeof value === "string" || typeof value === "boolean" ? value : undefined,
		);
	}

	/** 内置 ask_user：阻塞等用户作答。用户主动关闭卡片 = dismissed（agent 自主继续），不是取消 */
	async askQuestions(questions: AskUserQuestion[], signal?: AbortSignal): Promise<AskQuestionsResult> {
		const { value, reason } = await this.open("questions", { title: "", questions }, { signal });
		if (Array.isArray(value)) return { status: "answered", answers: value };
		return reason === "answered" ? { status: "dismissed" } : { status: "cancelled" };
	}

	/** 统一打开入口：注册 pending、分发请求事件，直到应答/超时/中止/会话关闭结算 */
	private open(
		kind: ExtensionDialogKind,
		fields: ExtensionDialogFields,
		opts?: ExtensionDialogOpts,
	): Promise<{ value: DialogValue; reason: ExtensionDialogResolved["reason"] }> {
		const id = `dlg-${this.sessionId}-${this.seq++}`;
		const request: ExtensionDialogRequest = {
			id,
			sessionId: this.sessionId,
			kind,
			title: fields.title,
			...(fields.message !== undefined ? { message: fields.message } : {}),
			...(fields.options !== undefined ? { options: fields.options } : {}),
			...(fields.placeholder !== undefined ? { placeholder: fields.placeholder } : {}),
			...(fields.prefill !== undefined ? { prefill: fields.prefill } : {}),
			...(fields.questions !== undefined ? { questions: fields.questions } : {}),
			...(opts?.timeout !== undefined ? { timeoutMs: opts.timeout } : {}),
			requestedAt: Date.now(),
		};
		// 请求到达前已中止：不 dispatch，直接按取消结算（诚实取消，fail-closed）
		if (opts?.signal?.aborted) {
			this.listeners.onResolved({ sessionId: this.sessionId, requestId: id, reason: "aborted" });
			return Promise.resolve({ value: CANCEL_VALUE[kind], reason: "aborted" });
		}
		return new Promise((resolve) => {
			const entry: PendingEntry = {
				request,
				resolve,
				timer: undefined,
				signal: opts?.signal,
				onAbort: undefined,
				settled: false,
			};
			if (opts?.timeout !== undefined && opts.timeout > 0) {
				entry.timer = setTimeout(() => this.settle(id, "timeout"), opts.timeout);
			}
			if (opts?.signal) {
				entry.onAbort = () => this.settle(id, "aborted");
				opts.signal.addEventListener("abort", entry.onAbort, { once: true });
			}
			this.pending.set(id, entry);
			this.listeners.onRequest(request);
		});
	}

	/** 用户应答（renderer IPC；confirm 的 confirmed !== true 一律 false，fail-closed） */
	respond(requestId: string, answer: ExtensionDialogRespond): void {
		const entry = this.pending.get(requestId);
		if (!entry || entry.settled) return;
		if ("cancelled" in answer) {
			this.settle(requestId, "answered");
			return;
		}
		if (entry.request.kind === "confirm") {
			this.settle(requestId, "answered", "confirmed" in answer && answer.confirmed === true);
			return;
		}
		if (entry.request.kind === "questions") {
			// 不合法的应答（标签不属选项/条数不符）抛错且不结算：卡片保持待回答，让用户改正
			if ("answers" in answer && entry.request.questions) {
				const answers = normalizeAskUserAnswers(entry.request.questions, answer.answers);
				this.settle(requestId, "answered", answers);
			}
			return;
		}
		this.settle(
			requestId,
			"answered",
			"value" in answer && typeof answer.value === "string"
				? answer.value
				: CANCEL_VALUE[entry.request.kind],
		);
	}

	/** 当前未结算请求快照（观测口；对齐上游 listPending，测试与调试用） */
	listPending(): ExtensionDialogRequest[] {
		return [...this.pending.values()].map((entry) => entry.request);
	}

	/** 会话关闭兜底：全部按 sessionClosed 结算（扩展 Promise 落取消值，agent 不悬挂） */
	dispose(): void {
		for (const id of [...this.pending.keys()]) this.settle(id, "sessionClosed");
	}

	/** 统一结算出口：resolve + 广播 resolved；重复 settle 幂等 */
	private settle(requestId: string, reason: ExtensionDialogResolved["reason"], value?: DialogValue): void {
		const entry = this.pending.get(requestId);
		if (!entry || entry.settled) return;
		entry.settled = true;
		if (entry.timer !== undefined) clearTimeout(entry.timer);
		if (entry.signal && entry.onAbort) entry.signal.removeEventListener("abort", entry.onAbort);
		this.pending.delete(requestId);
		entry.resolve({ value: value !== undefined ? value : CANCEL_VALUE[entry.request.kind], reason });
		this.listeners.onResolved({
			sessionId: entry.request.sessionId,
			requestId,
			reason,
		});
	}
}
