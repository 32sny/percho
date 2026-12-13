import {
	type ComposerDocument,
	composerDocumentFromText,
	composerDocumentText,
	type ImageInput,
	type MessageMode,
} from "@percho/shared";
import { type MouseEvent as ReactMouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { getPi } from "../../api";
import { useActiveModelInfo, useSessionReadOnly } from "../../hooks/use-session-state";
import { type MessageKey, useT } from "../../i18n";
import { selectActiveCwd } from "../../lib/active-cwd";
import { prepareImageAttachment } from "../../lib/image-attachment";
import { RegionHost } from "../../plugins/RegionHost";
import { UI_REGIONS } from "../../plugins/slots";
import {
	COMPOSER_FOCUS_EVENT,
	type DraftImage,
	EMPTY_DRAFT,
	NEW_SESSION_DRAFT_KEY,
	useDraftStore,
} from "../../stores/drafts";
import { useSessionsStore } from "../../stores/sessions";
import { pushToast } from "../../stores/toasts";
import { selectTranscript, useTranscriptStore } from "../../stores/transcript";
import { ImagePreviewOverlay } from "../chat/ImagePreview";
import { ArrowUpIcon, ChevronDownIcon, PencilIcon, PlusIcon, StopIcon } from "../icons";
import { SESSION_DRAG_MIME } from "../sidebar/SessionRow";
import { Tooltip } from "../ui/Tooltip";
import { AtMenu } from "./AtMenu";
import { AttachmentTray } from "./AttachmentTray";
import { ComposerEditor } from "./ComposerEditor";
import { ContextRing } from "./ContextRing";
import { type ComposerEditorHandle, composerDocumentCompletionText } from "./editor-document";
import { ModelPicker } from "./ModelPicker";
import { PermissionPicker } from "./PermissionPicker";
import { commitFilePaste, fileReferenceParts, planFilePaste } from "./paste-files";
import { QueueBar, type QueueItemAction } from "./QueueBar";
import { QuoteChip } from "./QuoteChip";
import { SendErrorBar } from "./SendErrorBar";
import { SendModeMenu, type SendModePick } from "./SendModeMenu";
import { SlashMenu } from "./SlashMenu";
import { slashPresentation } from "./slash-label";
import { readTransferItems, resolveTransferPaths } from "./transfer-files";
import { useAtCompletion } from "./use-at-completion";
import { useComposerSend } from "./use-composer-send";
import { useSlashMenu } from "./use-slash-menu";

/**
 * 命中这些元素的 mousedown 不接管为「聚焦正文」：它们各有自己的交互或原生行为。
 * `[data-composer-overlay]` = 模型/权限弹层根（弹层就渲染在输入框盒子里，不是 portal）。
 */
const COMPOSER_FOCUS_BLOCKERS =
	"button, a, input, textarea, select, label, [role='menu'], [role='listbox'], [role='dialog'], [contenteditable='true'], [data-composer-overlay]";

/**
 * 底部输入框：自动增高、Enter 发送、生成中变停止；centered 用于空态居中布局。
 * 逻辑域拆在同目录 hooks（use-composer-send / use-slash-menu / use-at-completion），
 * 本组件只做装配与键盘事件的分发组合。
 */
export function Composer({ centered = false }: { centered?: boolean }) {
	const t = useT();
	const activeSessionId = useSessionsStore((s) => s.activeSessionId);
	/** 只读会话（subagent 产物检视）：输入/发送/图片全禁，模型与思考档位选择器置灰 */
	const readOnly = useSessionReadOnly();
	const cwd = useSessionsStore(selectActiveCwd);
	/** 信任决策应答后递增：新会话页的斜杠菜单按新决策（信任与否）重拉命令 */
	const trustVersion = useSessionsStore((s) => s.trustVersion);
	const transcript = useTranscriptStore((s) => selectTranscript(s, activeSessionId));
	/** 扩展 setEditorText 预填来源（一次性提示；用户首次键入清除） */
	const extensionPrefillSource = transcript.extensionPrefillSource;
	/** 图片门控数据源：当前生效模型（会话覆写 ?? 全局默认 → models 表解析，useActiveModelInfo 收拢点） */
	const activeModelInfo = useActiveModelInfo();
	/** 当前模型是否支持图片输入；fail-open：模型未知/字段缺省一律按支持，只拦 imageInput === false */
	const imagesSupported = activeModelInfo?.imageInput !== false;
	/** 输入内容（文本/图片/命令胶囊）按会话持久：真实会话用 sessionId、新会话页用固定 key，不丢也不串 */
	const draftKey = activeSessionId ?? NEW_SESSION_DRAFT_KEY;
	const draft = useDraftStore((s) => s.bySession[draftKey] ?? EMPTY_DRAFT);
	const { text, images, slashCommand, attachments, quotes } = draft;
	const document = draft.document ?? composerDocumentFromText(text);
	const completionText = composerDocumentCompletionText(document);
	const updateDraft = useDraftStore((s) => s.updateDraft);
	const setComposerDocument = (next: ComposerDocument) => {
		const plainText = composerDocumentText(next);
		updateDraft(draftKey, (current) => ({
			...current,
			document: next,
			text: plainText,
		}));
	};
	const setImages = (updater: DraftImage[] | ((prev: DraftImage[]) => DraftImage[])) => {
		updateDraft(draftKey, (d) => ({
			...d,
			images: typeof updater === "function" ? updater(d.images) : updater,
		}));
	};
	const setSlashCommand = (command: string | null) => {
		updateDraft(draftKey, (d) => ({ ...d, slashCommand: command }));
	};
	const setAttachments = (updater: string[] | ((prev: string[]) => string[])) => {
		updateDraft(draftKey, (d) => ({
			...d,
			attachments: typeof updater === "function" ? updater(d.attachments) : updater,
		}));
	};
	const appendAttachments = useCallback(
		(paths: string[]) => {
			if (paths.length === 0) return;
			updateDraft(draftKey, (d) => ({
				...d,
				attachments: [...new Set([...d.attachments, ...paths])],
			}));
		},
		[draftKey, updateDraft],
	);
	const setQuotes = (updater: string[] | ((prev: string[]) => string[])) => {
		updateDraft(draftKey, (d) => ({
			...d,
			quotes: typeof updater === "function" ? updater(d.quotes) : updater,
		}));
	};
	const [previewImage, setPreviewImage] = useState<ImageInput | null>(null);
	const editorRef = useRef<ComposerEditorHandle>(null);
	const boxRef = useRef<HTMLDivElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const followUpQueue = transcript.followUpQueue;
	/**
	 * 压缩进行中（会话事件态）：驱动占位符等**可见指示**。
	 * 不再单独据此禁发——手动压缩/kind 未知才拦截，自动压缩允许排队，见 `send.compactionPolicy`。
	 */
	const compacting = transcript.compacting;
	/** 输入框有内容：streaming 中按钮从停止切回发送（入队后文本清空自动切回停止） */
	const hasContent =
		Boolean(text.trim()) ||
		document.parts.some((part) => part.type !== "text") ||
		images.length > 0 ||
		Boolean(slashCommand) ||
		attachments.length > 0 ||
		quotes.length > 0;

	const send = useComposerSend({
		draftKey,
		activeSessionId,
		followUpQueue,
		compacting,
		agentActive: transcript.agentActive,
		imagesSupported,
	});
	const { sending, error, setError, feedback, showFeedback, ensureSession, runSlashCommand, handleSend } =
		send;
	// 附件预处理（缩图）在途的 promise：发送前要等它们落地，否则「粘图立刻回车」会把图丢了
	// （预处理要几百 ms，以前 FileReader 只需几 ms，这个窗口可忽略；现在不能）
	const preparingRef = useRef<Promise<unknown>[]>([]);
	// 等完图片准备后沿用最新运行态；草稿字段由 handleSend 按 draftKey 同步读取。
	const latestSendRef = useRef(handleSend);
	latestSendRef.current = handleSend;
	const preparingSendRef = useRef(false);
	const sendWhenReady = async (mode: MessageMode = "queue") => {
		if (readOnly || preparingSendRef.current) return;
		const originSessionId = activeSessionId;
		const originDraftKey = draftKey;
		preparingSendRef.current = true;
		try {
			// 不提前清除 promise；新的发送入口必须等同一批图片落入原草稿。
			while (preparingRef.current.length > 0) {
				await Promise.all(preparingRef.current);
			}
			// 等图期间切会话后，不能调用另一会话的最新发送闭包。
			if (useSessionsStore.getState().activeSessionId !== originSessionId) return;
			const originSession = useSessionsStore
				.getState()
				.sessions.find((session) => session.sessionId === originSessionId);
			if (originSession?.readOnly) return;
			await latestSendRef.current(mode);
		} catch (error) {
			if ((useSessionsStore.getState().activeSessionId ?? NEW_SESSION_DRAFT_KEY) === originDraftKey) {
				setError(error instanceof Error ? error.message : String(error));
			}
		} finally {
			preparingSendRef.current = false;
		}
	};
	/** Ctrl+Enter / 菜单与普通发送共用图片预处理屏障，不记忆发送模式。 */
	const sendInterruptWhenReady = () => sendWhenReady("interrupt");
	const handleQueueAction = (item: { messageId: string; preview: string }, action: QueueItemAction) => {
		if (action === "recover") void send.recoverPending(item);
		else void send.changePending(item, action);
	};
	const focusEditor = () => editorRef.current?.focus();

	/**
	 * 点盒子空白处也进入输入状态：正文只有一行高，正文与底部图标行之间的留白、图标行右侧
	 * 的大片空隙原先点了没反应，还会把刚拿到的光标弄丢。
	 *
	 * 用 mousedown 而不是 click：焦点与原生聚焦同刻完成，不会先失焦再聚焦闪一下。
	 * preventDefault 是关键 —— 否则 mousedown 的默认行为会把选区/焦点清掉。
	 * 命中交互元素（按钮/输入/菜单/弹层…）一律不插手：那是它们自己的事，
	 * 抢过来会让弹层刚开就被关、滑块拖不动。
	 */
	const handleComposerMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
		const target = event.target;
		if (target instanceof Element && target.closest(COMPOSER_FOCUS_BLOCKERS)) return;
		event.preventDefault();
		editorRef.current?.focus();
	};
	// 忙碌保守并集：真实事件态（phase/agentActive）与控制快照相位任一忙即忙——两份真源不互相覆盖
	const control = transcript.control;
	const controlPhase = control?.phase ?? "idle";
	const controlBusy = controlPhase !== "idle";
	const isStreaming = transcript.phase === "streaming" || sending;
	const isBusy = isStreaming || transcript.agentActive || compacting || controlBusy;
	/** 运行中的待发控制项（QueueBar 新形态；legacy 回退 followUpQueue 文本） */
	const controlItems = control?.items ?? [];
	/** 模式菜单一次性开关（不记默认；Esc 只关菜单不取消） */
	const [modeMenuOpen, setModeMenuOpen] = useState(false);
	const sendGroupRef = useRef<HTMLDivElement>(null);
	const closeModeMenu = useCallback(() => setModeMenuOpen(false), []);
	const modeMenuDraftKeyRef = useRef(draftKey);
	useEffect(() => {
		// 会话切换、清空草稿、任务结束或转只读后，不能把菜单带到下一次运行。
		if (modeMenuDraftKeyRef.current !== draftKey || !isBusy || !hasContent || readOnly) {
			setModeMenuOpen(false);
		}
		modeMenuDraftKeyRef.current = draftKey;
	}, [draftKey, isBusy, hasContent, readOnly]);
	// 压缩只阻塞「手动/未知」；自动压缩允许排队→菜单保持可用（与发送门禁同一规则，见 compaction-gate.ts）
	const modeDisabledReason: MessageKey | null = readOnly
		? "composer.modeDisabledReadOnly"
		: send.compactionPolicy.blocked
			? "composer.modeDisabledCompacting"
			: slashCommand
				? "composer.modeDisabledSlash"
				: null;
	const placeholder = readOnly
		? t("composer.placeholderReadOnly")
		: compacting
			? t("composer.placeholderCompacting")
			: controlPhase === "blocked"
				? t("composer.placeholderBlocked")
				: controlPhase === "interrupting"
					? t("composer.placeholderInterrupting")
					: isBusy
						? t("composer.placeholderQueued")
						: t("composer.placeholder");

	const slash = useSlashMenu({
		activeSessionId,
		cwd,
		trustVersion,
		text: completionText,
		slashCommand,
		setSlashCommand,
		editorRef,
		ensureSession,
		runSlashCommand,
		// 斜杠菜单的 skill/模板命令也要等附件预处理（它们同样可能带图）
		handleSend: sendWhenReady,
		showFeedback,
		setError,
	});

	const selectedSlashCommand = slash.slashCommands.find((command) => command.name === slashCommand);
	const slashLabel = selectedSlashCommand ? slashPresentation(selectedSlashCommand, t).label : slashCommand;

	const at = useAtCompletion({
		cwd,
		draftKey,
		text: completionText,
		attachments,
		slashOpen: slash.slashOpen,
		setAttachments,
		editorRef,
	});

	// Editor host owns contenteditable sizing.

	// 撤回回填草稿后聚焦输入框继续编辑（sessions store 派发，window 事件解耦组件间依赖）
	useEffect(() => {
		const onFocusRequest = () => editorRef.current?.focus();
		window.addEventListener(COMPOSER_FOCUS_EVENT, onFocusRequest);
		return () => window.removeEventListener(COMPOSER_FOCUS_EVENT, onFocusRequest);
	}, []);

	// 点击输入框容器外部时收起命令/文件面板（文本保留；继续输入时恢复）
	const { setSlashDismissed } = slash;
	const { setAtDismissed } = at;
	useEffect(() => {
		if (!slash.slashOpen && !at.atOpen) return;
		const onPointerDown = (e: PointerEvent) => {
			if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
				setSlashDismissed(true);
				setAtDismissed(true);
			}
		};
		window.addEventListener("pointerdown", onPointerDown);
		return () => window.removeEventListener("pointerdown", onPointerDown);
	}, [slash.slashOpen, at.atOpen, setSlashDismissed, setAtDismissed]);

	/** 文档变化：重置菜单折叠态 + 探测光标前 @ / slash token（传入 completionText 屏蔽已有引用）；同时清预填来源提示 */
	const handleDocumentChange = (
		nextDocument: ComposerDocument,
		nextCompletionText: string,
		selection: { start: number; end: number },
	) => {
		if (extensionPrefillSource) useTranscriptStore.getState().clearExtensionPrefill(activeSessionId ?? "");
		slash.setSlashDismissed(false);
		at.setAtDismissed(false);
		setComposerDocument(nextDocument);
		slash.updateToken(nextCompletionText, selection.end);
		at.updateToken(nextCompletionText, selection.end);
	};

	/** 光标移动（点击/方向键）：重探 slash token（@ 菜单仅输入驱动，点进去不弹） */
	const handleSelectionChange = (nextCompletionText: string, selection: { start: number; end: number }) => {
		slash.updateToken(nextCompletionText, selection.end);
	};

	const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
		if (at.handleKeyDown(e)) return;
		if (slash.handleKeyDown(e)) return;
		// 胶囊撤销：Esc（任意文本态，菜单未消费时）；空编辑器 Backspace/Delete 先 @ 胶囊后 slash 胶囊
		if (slashCommand && e.key === "Escape") {
			slash.restoreSlashPill(e);
			return;
		}
		if (document.parts.length === 0 && (e.key === "Backspace" || e.key === "Delete")) {
			// 胶囊撤销：视觉由近及远（@ 文件 → slash 命令 → 引用）
			if (attachments.length > 0) {
				e.preventDefault();
				at.handleAttachmentRemove(attachments.length - 1);
				return;
			}
			if (slashCommand) {
				slash.restoreSlashPill(e);
				return;
			}
			if (quotes.length > 0) {
				e.preventDefault();
				setQuotes((prev) => prev.slice(0, -1));
				return;
			}
		}
		if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
			// Ctrl+Enter = 打断并发送（仅输入焦点、无 IME 合成、无菜单/弹窗打开时）
			if (e.ctrlKey) {
				if (modeMenuOpen || slash.slashOpen || at.atOpen) return;
				e.preventDefault();
				void sendInterruptWhenReady();
				return;
			}
			e.preventDefault();
			void sendWhenReady();
		}
	};

	const handleFiles = useCallback(
		(files: FileList | File[] | null) => {
			if (!files || files.length === 0 || !imagesSupported) return;
			for (const file of Array.from(files)) {
				if (!file.type.startsWith("image/")) continue;
				// 在进入草稿时保留文件名，仅用于输入栏展示；发送仍只读取 ImageInput 的 data/mimeType。
				const prepared = prepareImageAttachment(file).then((image) => {
					updateDraft(draftKey, (draft) => ({
						...draft,
						images: [...draft.images, { ...image, name: file.name || undefined }],
					}));
				});
				preparingRef.current.push(prepared);
				void prepared.finally(() => {
					preparingRef.current = preparingRef.current.filter((p) => p !== prepared);
				});
			}
		},
		[draftKey, imagesSupported, updateDraft],
	);

	// Electron sandbox 中 File.path 已移除；图片走真实预览/发送管线，Markdown 等文件走轻量文件名胶囊。
	// 另收本应用内的会话行拖拽（自定义 MIME）：后端转录成临时 md → 走同一条附件胶囊管线（@路径 惰性读取）。
	useEffect(() => {
		if (readOnly) return;
		const containsSessionDrag = (event: DragEvent) =>
			event.dataTransfer?.types.includes(SESSION_DRAG_MIME) ?? false;
		const containsFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
		const onDragOver = (event: DragEvent) => {
			if (!containsFiles(event) && !containsSessionDrag(event)) return;
			event.preventDefault();
			if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
		};
		const onDrop = (event: DragEvent) => {
			if (!event.dataTransfer) return;
			// 会话拖拽分支：自定义 MIME 不含 Files，与文件拖放互不干扰
			if (containsSessionDrag(event)) {
				event.preventDefault();
				const raw = event.dataTransfer.getData(SESSION_DRAG_MIME);
				let payload: {
					sessionId: string;
					sessionFile?: string;
					name?: string;
				} | null = null;
				try {
					payload = JSON.parse(raw) as {
						sessionId: string;
						sessionFile?: string;
						name?: string;
					};
				} catch {
					payload = null;
				}
				if (!payload?.sessionId) return;
				// name：左栏显示名，后端用作转录文件名（否则未打开会话会退化成 UUID 文件名）
				getPi()
					.exportSessionTranscript({
						sessionId: payload.sessionId,
						sessionFile: payload.sessionFile,
						...(payload.name ? { name: payload.name } : {}),
					})
					.then(({ path }) => appendAttachments([path]))
					.catch((error) => {
						console.error("会话转录导出失败", error);
						pushToast("error", "toast.sessionTranscriptFailed");
					});
				return;
			}
			if (!containsFiles(event)) return;
			event.preventDefault();
			const transfer = event.dataTransfer.items?.length
				? readTransferItems(event.dataTransfer.items)
				: {
						files: Array.from(event.dataTransfer.files).map((file) => ({
							file,
							directory: false,
						})),
						images: Array.from(event.dataTransfer.files).filter((file) => file.type.startsWith("image/")),
					};
			const documents = transfer.files.filter((entry) => !entry.file.type.startsWith("image/"));
			if (transfer.images.length > 0) {
				if (!imagesSupported) pushToast("warning", "composer.imageUnsupported");
				else handleFiles(transfer.images);
			}
			if (documents.length > 0) {
				const resolved = resolveTransferPaths(documents, getPi().getPathForFile);
				if (resolved.unreadable > 0) pushToast("warning", "composer.filePathUnavailable");
				if (resolved.refs.length > 0) {
					editorRef.current?.insertReferences(fileReferenceParts(resolved.refs));
				}
			}
		};
		window.addEventListener("dragover", onDragOver);
		window.addEventListener("drop", onDrop);
		return () => {
			window.removeEventListener("dragover", onDragOver);
			window.removeEventListener("drop", onDrop);
		};
	}, [appendAttachments, handleFiles, imagesSupported, readOnly]);

	/** 粘贴图片或本地文件/目录：图片走预处理，普通文件/目录在光标处落成 file token */
	const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
		const items = e.clipboardData?.items;
		if (!items) return;
		const plan = planFilePaste({
			items,
			isRemote: false,
			imagesSupported,
			getPathForFile: getPi().getPathForFile,
		});
		if (!plan.handled) return;
		e.preventDefault();
		commitFilePaste(plan, {
			selectionRange: () =>
				editorRef.current?.selectionRange() ?? {
					start: text.length,
					end: text.length,
				},
			insertReferences: (references, range) => editorRef.current?.insertReferences(references, range),
			addImages: handleFiles,
			toast: (message) => pushToast("warning", message),
		});
	};

	// pr 额外 4px：消息区是经典滚动条 + scrollbar-gutter:stable（.chat-scrollbar 宽 4px），
	// 输入框不补这 4px 时右边界总比正文短一截，窄窗口里就是「错位」感。
	return (
		<div
			ref={boxRef}
			className={centered ? "w-full max-w-[760px]" : "shrink-0 pl-6 pr-[calc(1.5rem+4px)] pb-3"}
		>
			{/* relative：保留为输入框菜单与图片预览的定位锚 */}
			<div className="relative mx-auto max-w-[760px]">
				{error && <SendErrorBar error={error} onRetry={() => void sendWhenReady()} />}
				{feedback && !error && (
					<p
						className={`mb-1.5 text-ui-12 leading-[calc(1_/_0.75)] ${feedback.tone === "warn" ? "text-amber-500" : "text-ink-dim"}`}
					>
						{feedback.message}
					</p>
				)}
				{slash.slashOpen && (
					<SlashMenu
						commands={slash.slashCommands}
						query={slash.slashQuery}
						selectedIndex={slash.slashSelected}
						onSelectedIndexChange={slash.setSlashSelected}
						onPick={(command) => void slash.handleSlashPick(command)}
					/>
				)}
				{at.atOpen && (
					<AtMenu
						files={at.atFiltered}
						selectedIndex={at.atSelected}
						onSelectedIndexChange={at.setAtSelected}
						onPick={at.handleAtPick}
					/>
				)}
				{controlItems.length > 0 ? (
					<QueueBar items={controlItems} onAction={handleQueueAction} />
				) : followUpQueue.length > 0 ? (
					<QueueBar
						legacyText={followUpQueue[0] ?? ""}
						onRestore={() => void send.handleRestoreQueue(focusEditor)}
					/>
				) : null}
				{/* 停止操作状态行：interrupting（5s 后 slow 换文案）/ blocked 与占位符区分展示 */}
				{controlPhase === "interrupting" && control?.operation?.slow && (
					<p className="mb-1.5 text-ui-12 text-amber-500">{t("composer.stoppingSlow")}</p>
				)}
				{/* 扩展 setEditorText 预填提示（画板⑩）：一次性来源标注，首次键入即清除 */}
				{extensionPrefillSource && (
					<div className="flex items-center gap-1.5 px-1 text-ui-11 text-ink-faint">
						<PencilIcon size={11} />
						{t("interaction.prefillNote", { source: extensionPrefillSource })}
					</div>
				)}
				{/* biome-ignore lint/a11y/noStaticElementInteractions: 点留白 = 聚焦正文（与直接点 textarea 等价，纯便利）；
				    不给盒子加 role/ tabIndex，那会让读屏多出一个空的可聚焦区域 */}
				<div
					onMouseDown={handleComposerMouseDown}
					className="rounded-[20px] border-[0.5px] border-border bg-surface shadow-soft"
				>
					<AttachmentTray
						draftKey={draftKey}
						images={images}
						attachments={attachments}
						readOnly={readOnly}
						onPreview={setPreviewImage}
						onRemoveImage={(index) => setImages((prev) => prev.filter((_, i) => i !== index))}
						onRemoveAttachment={at.handleAttachmentRemove}
					/>
					{/* 托盘有芯片时补一条中段实、两头淡出的发丝线，拉开托盘与正文的呼吸（设计稿 variant-b）；
					    没附件时不画，避免空托盘下多一条无来由的线 */}
					{(images.length > 0 || attachments.length > 0) && <div className="fade-rule mx-3.5" />}
					{/* 引用胶囊区：独占顶部一行贴边（专为选中引用留的位置，不占正文宽度） */}
					{quotes.length > 0 && (
						<div className="flex flex-wrap items-center gap-1.5 px-3 pt-2">
							{quotes.map((quote) => (
								<QuoteChip
									key={quote}
									quote={quote}
									onRemove={() => setQuotes((prev) => prev.filter((q) => q !== quote))}
								/>
							))}
						</div>
					)}
					{/* 外层与 host 位置稳定，切换命令胶囊时不卸载编辑器。 */}
					<div className={`px-4 pb-5.5 ${quotes.length > 0 ? "pt-1.5" : "pt-2"}`}>
						<div className={slashCommand ? "flex flex-wrap items-start gap-x-1.5 gap-y-1" : undefined}>
							{slashCommand && (
								<span className="mt-0.5 flex shrink-0 select-none items-center rounded-md bg-surface px-2 py-0.5 font-mono text-ui-12 leading-5 text-ink-2 shadow-pop">
									{slashLabel !== slashCommand && <span className="mr-1.5">{slashLabel}</span>}/{slashCommand}
								</span>
							)}
							<ComposerEditor
								key={draftKey}
								draftKey={draftKey}
								ref={editorRef}
								className={`max-h-[200px] overflow-y-auto bg-transparent text-ui-14 leading-relaxed outline-none placeholder:text-ink-faint select-text thin-scrollbar ${
									slashCommand ? "min-w-[140px] flex-1" : "w-full"
								}`}
								placeholder={slashCommand ? t("slash.argPlaceholder") : placeholder}
								document={document}
								disabled={readOnly}
								onChange={handleDocumentChange}
								onSelectionChange={handleSelectionChange}
								onKeyDown={handleKeyDown}
								onPaste={handlePaste}
							/>
						</div>
					</div>
					<div className="flex min-w-0 items-center gap-2 px-3 pb-2">
						<input
							ref={fileInputRef}
							type="file"
							accept="image/*"
							multiple
							className="hidden"
							onChange={(e) => {
								handleFiles(e.target.files);
								e.target.value = "";
							}}
						/>
						<button
							type="button"
							className="-ml-1 flex h-7 w-7 items-center justify-center rounded-lg text-ink-dim transition-colors hover:bg-hover hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
							aria-label={t("composer.addImage")}
							title={!imagesSupported ? t("composer.imageUnsupported") : undefined}
							disabled={readOnly || !imagesSupported}
							onClick={() => fileInputRef.current?.click()}
						>
							<PlusIcon size={18} />
						</button>
						<div className={readOnly ? "pointer-events-none opacity-40" : undefined}>
							<PermissionPicker />
						</div>
						<div className="flex-1" />
						<ContextRing />
						<RegionHost region={UI_REGIONS.ComposerFooter} />
						<div className={`min-w-0 ${readOnly ? "pointer-events-none opacity-40" : ""}`}>
							<ModelPicker />
						</div>
						{/* 运行中草稿才显示一次性发送模式入口；普通发送始终 queue。 */}
						{hasContent && (
							<div
								ref={sendGroupRef}
								className={
									isBusy && !readOnly
										? "relative flex h-8 shrink-0 items-center rounded-full bg-hover pl-0.5"
										: "relative shrink-0"
								}
							>
								{isBusy && !readOnly && (
									<Tooltip label={t("composer.modeMenuTitle")} align="end">
										<button
											type="button"
											className="flex h-7 w-6 items-center justify-center rounded-full text-ink-2 transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-faint"
											aria-label={t("composer.modeMenuTitle")}
											aria-haspopup="menu"
											aria-expanded={modeMenuOpen}
											onKeyDown={(event) => {
												if (event.key === "ArrowDown" || event.key === "ArrowUp") {
													event.preventDefault();
													setModeMenuOpen(true);
												}
											}}
											onClick={() => setModeMenuOpen((open) => !open)}
										>
											<ChevronDownIcon size={12} />
										</button>
									</Tooltip>
								)}
								<Tooltip label={t(isBusy ? "composer.queueSend" : "composer.send")} align="end">
									<button
										type="button"
										className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink text-on-ink transition-colors hover:bg-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-faint disabled:opacity-30"
										disabled={readOnly || sending}
										onClick={() => void sendWhenReady()}
										aria-label={t(isBusy ? "composer.queueSend" : "composer.send")}
									>
										<ArrowUpIcon size={20} />
									</button>
								</Tooltip>
								{modeMenuOpen && isBusy && !readOnly && (
									<SendModeMenu
										anchorRef={sendGroupRef}
										disabledReason={modeDisabledReason}
										onPick={(mode: SendModePick) => void sendWhenReady(mode)}
										onClose={closeModeMenu}
									/>
								)}
							</div>
						)}
						{/* 停止始终独立；有草稿时降为次级视觉，点击不发送或清除草稿。 */}
						{isBusy && (
							<Tooltip label={t("composer.stop")} align="end">
								<button
									type="button"
									className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-faint ${
										hasContent
											? "bg-hover text-ink-2 hover:bg-err hover:text-on-ink"
											: "bg-ink text-on-ink hover:bg-err"
									}`}
									onClick={() => void send.handleStop()}
									aria-label={t("composer.stop")}
								>
									<StopIcon />
								</button>
							</Tooltip>
						)}
					</div>
				</div>
			</div>
			{previewImage && <ImagePreviewOverlay image={previewImage} onClose={() => setPreviewImage(null)} />}
		</div>
	);
}
