import { parseSessionEntries, type SessionEntry, type SessionManager } from "@earendil-works/pi-coding-agent";
import {
	ASK_USER_TOOL_NAME,
	applyPerchoSubagentNotification,
	applySubagentNotification,
	composerDocumentText,
	extractSubagentRuns,
	type ImageInput,
	modelGenerationStats,
	PERCHO_SUBAGENT_NOTIFICATION_TYPE,
	type PerchoSubagentNotificationDetails,
	parseExpandedSkillInvocation,
	parsePerchoSubagentNotification,
	parseSubagentNotification,
	previewExcerpt,
	readAskUserReceipt,
	readChartDetails,
	readComposerDocument,
	type SessionMessage,
	type SessionNavigationEntry,
	type SessionToolCall,
} from "@percho/shared";

/**
 * pi 消息 → 中立 SessionMessage 的纯函数集（历史回放 / fork / recall / 导出共用）。
 * 不依赖 PiBackend 实例状态，可独立单测（见 test/recall.test.ts）。
 */

/** 消息 content 块（pi-ai 结构，仅读取所需字段） */
export interface ContentBlock {
	type: string;
	text?: string;
	thinking?: string;
	id?: string;
	name?: string;
	arguments?: Record<string, unknown>;
	data?: string;
	mimeType?: string;
}

export interface RawMessage {
	role: string;
	content?: string | ContentBlock[];
	toolCallId?: string;
	isError?: boolean;
	timestamp?: number;
	/** 工具结果结构化详情（show_image 在此带图片；模型不可见） */
	details?: unknown;
	/** toolResult 消息的工具名（getTodos 扫 todo 结果用） */
	toolName?: string;
	/** custom 消息的自定义类型（getTodos 扫 todo-reminder 恢复消息用） */
	customType?: string;
	/** 仅由当前分支的 context_edit 事实派生，不采信 message 的同名持久字段。 */
	sourceErrorOmitted?: boolean;
	/** LLM 停因（assistant 消息；"error" 时历史回放产错误卡；旧会话文件无此字段 → undefined） */
	stopReason?: string;
	/** 模型输出用量与生成耗时，旧记录可能缺失。 */
	usage?: { output?: number };
	durationMs?: number;
	/** LLM 错误详情（stopReason==="error" 时存在） */
	errorMessage?: string;
	/** 压缩回放标记（合成项，role==="compaction"）：摘要正文 */
	summary?: string;
	/** 压缩回放标记：压缩前 token 数 */
	tokensBefore?: number;
}

/** show_image toolResult.details → { images, paths }（兼容旧单图 { path, image } 形状；不符返回 null） */
function showImageFromDetails(details: unknown): { images: ImageInput[]; paths: string[] } | null {
	const d = details as { paths?: unknown; images?: unknown; path?: unknown; image?: unknown } | undefined;
	const toImage = (raw: unknown): ImageInput | null => {
		const img = raw as { data?: unknown; mimeType?: unknown } | undefined;
		if (typeof img?.data !== "string" || typeof img?.mimeType !== "string") return null;
		return { data: img.data, mimeType: img.mimeType };
	};
	if (Array.isArray(d?.images)) {
		const images = d.images.map(toImage).filter((img): img is ImageInput => img !== null);
		if (images.length === 0) return null;
		const paths = Array.isArray(d?.paths) ? d.paths.filter((p): p is string => typeof p === "string") : [];
		return { images, paths };
	}
	const legacy = toImage(d?.image);
	if (!legacy) return null;
	return { images: [legacy], paths: typeof d?.path === "string" ? [d.path] : [] };
}

export function blockText(content: string | ContentBlock[] | undefined): string {
	if (typeof content === "string") return content;
	return (content ?? [])
		.filter((c) => c.type === "text" && c.text)
		.map((c) => c.text ?? "")
		.join("");
}

export function blockThinking(content: ContentBlock[] | undefined): string {
	return (content ?? [])
		.filter((c) => c.type === "thinking" && c.thinking)
		.map((c) => c.thinking ?? "")
		.join("");
}

export function blockToolCalls(
	content: ContentBlock[] | undefined,
): Array<{ tool: SessionToolCall; index: number }> {
	return (content ?? [])
		.map((c, index) => ({ c, index }))
		.filter(({ c }) => c.type === "toolCall" && c.id)
		.map(({ c, index }) => ({
			tool: {
				id: c.id ?? "",
				name: c.name ?? "tool",
				args: JSON.stringify(c.arguments ?? {}),
				output: "",
				isError: false,
			},
			index,
		}));
}

export function blockImages(content: string | ContentBlock[] | undefined): ImageInput[] {
	if (typeof content === "string") return [];
	return (content ?? [])
		.filter((c) => c.type === "image" && c.data)
		.map((c) => ({ data: c.data as string, mimeType: (c.mimeType as string) ?? "image/png" }));
}

function deriveUserMessage(raw: RawMessage) {
	const sourceText = blockText(raw.content);
	const document = readComposerDocument(raw);
	const invocation = document ? null : parseExpandedSkillInvocation(sourceText);
	return {
		sourceText,
		document,
		invocation,
		text: document ? composerDocumentText(document) : invocation ? (invocation.args ?? "") : sourceText,
	};
}

/** Index the pinned branch without replaying tools, images, or skill expansion bodies. */
export function buildSessionNavigation(branch: readonly SessionEntry[]): SessionNavigationEntry[] {
	const nodes: SessionNavigationEntry[] = [];
	for (const entry of branch) {
		if (entry.type !== "message") continue;
		const raw: RawMessage = entry.message;
		if (raw.role === "user") {
			const { text, invocation } = deriveUserMessage(raw);
			const images = blockImages(raw.content).length;
			const excerpt = previewExcerpt(invocation ? `/${invocation.name} ${text}` : text);
			if (!text && !images && !invocation) continue;
			nodes.push({
				entryId: entry.id,
				ordinal: nodes.length,
				excerpt,
				timestamp: Number(raw.timestamp ?? Date.parse(entry.timestamp)) || 0,
				images,
			});
		} else if (raw.role === "assistant") {
			const node = nodes.at(-1);
			if (node && !node.reply) {
				const reply = previewExcerpt(blockText(raw.content));
				if (reply) node.reply = reply;
			}
		}
	}
	return nodes;
}

/**
 * 解析撤回目标 user entry：entryId 直接校验（非 user 消息拒绝）；否则按 text（+timestamp
 * 优先比对）从分支尾部向前匹配最近一条 user 消息 entry（实时消息无 entryId 时兜底）。
 * 导出供单测：只依赖 SessionManager 的只读接口。
 */
export function resolveRecallEntryId(
	sm: Pick<SessionManager, "getEntry" | "getBranch">,
	ref: { entryId?: string; text?: string; timestamp?: number },
): string {
	if (ref.entryId) {
		const e = sm.getEntry(ref.entryId);
		if (!e) throw new Error("Recall target message not found");
		if (e.type !== "message" || (e.message as RawMessage).role !== "user") {
			throw new Error("Recall target is not a user message");
		}
		return ref.entryId;
	}
	if (ref.text !== undefined || ref.timestamp !== undefined) {
		const branch = sm.getBranch();
		for (let i = branch.length - 1; i >= 0; i--) {
			const e = branch[i];
			if (e?.type !== "message") continue;
			const m = e.message as RawMessage;
			if (m.role !== "user") continue;
			// timestamp 同时给出时必须相等（毫秒碰撞军见，双重锚定防同文消息错配）
			if (ref.timestamp !== undefined && m.timestamp !== ref.timestamp) continue;
			if (ref.text !== undefined) {
				const text = blockText(m.content);
				const document = readComposerDocument(m);
				const projected = document ? composerDocumentText(document) : undefined;
				if (text !== ref.text && projected !== ref.text) continue;
			}
			return e.id;
		}
	}
	throw new Error("Recall target message not found");
}

/** 解析 fork 目标 entry：entryId 直接校验；否则按正文文本从分支尾部向前匹配 assistant 消息 */
export function resolveForkEntryId(
	sm: Pick<SessionManager, "getEntry" | "getBranch">,
	ref: { entryId?: string; text?: string },
): string {
	if (ref.entryId) {
		const e = sm.getEntry(ref.entryId);
		if (e) {
			// 只接受 assistant 消息作为 fork 点（与 text 分支同语义）；user/tool 条目拒绝防破坏分支结构（B7）
			if (e.type !== "message" || (e.message as RawMessage).role !== "assistant") {
				throw new Error("Fork target is not an assistant message");
			}
			return ref.entryId;
		}
		// entryId 未命中（如实时消息 entryId 缺失/已失效）→ 走 text 兑底
	}
	if (ref.text) {
		const branch = sm.getBranch();
		for (let i = branch.length - 1; i >= 0; i--) {
			const e = branch[i];
			if (e?.type !== "message") continue;
			const m = e.message as RawMessage;
			if (m.role !== "assistant") continue;
			if (blockText(m.content) === ref.text) return e.id;
		}
	}
	throw new Error("Fork target message not found");
}

/**
 * 只读解析会话文件内容（LAN 历史会话透视用）：不走 SessionManager.open（可能迁移写盘），
 * 纯函数 parseSessionEntries + 从文件末尾（leaf tip）沿 parentId 回溯出当前分支。
 * 分支语义与 getBranch() 一致：只保留当前分支上的消息。
 */
export function readSessionMessagesFromContent(
	content: string,
	opts?: BranchSessionMessagesOptions,
): SessionMessage[] {
	const entries = parseSessionEntries(content);
	// 当前分支：从最后一条 entry（leaf）沿 parentId 回溯
	const byId = new Map<string, (typeof entries)[number]>();
	for (const entry of entries) {
		if (entry.type !== "session") byId.set(entry.id, entry);
	}
	const branch: SessionEntry[] = [];
	let cursor = entries.length > 0 ? entries[entries.length - 1] : null;
	while (cursor && cursor.type !== "session") {
		branch.unshift(cursor);
		cursor = cursor.parentId ? (byId.get(cursor.parentId) ?? null) : null;
	}
	return toBranchSessionMessages(branch, opts);
}

/**
 * 从会话文件内容取显示名（未打开会话离线取名的唯一来源，与活跃态 `getSessionName()` 同源）：
 * 最后一条带非空 name 的 `session_info` 胜出；解析失败或无名字返回 undefined。
 * 只给转录文件名用，不改会话元数据。
 */
export function readSessionNameFromContent(content: string): string | undefined {
	let name: string | undefined;
	try {
		for (const entry of parseSessionEntries(content)) {
			if (entry.type !== "session_info") continue;
			const candidate = typeof entry.name === "string" ? entry.name.trim() : "";
			if (candidate) name = candidate;
		}
	} catch {
		return undefined;
	}
	return name;
}

/**
 * 当前分支 → UI 历史消息。必须读 getBranch() 的完整持久历史，而不是
 * AgentSession.messages（后者是发给模型的上下文，compaction 后会裁掉旧消息）。
 *
 * compaction entry 也按分支顺序插回去：压缩分割线的位置就是 entry 在树上的位置
 * （压缩发生时 entry 追加在当时的 leaf 之后），重开会话才能看到当时压过。
 */
export interface BranchSessionMessagesOptions {
	/**
	 * 内置后台派工批次的实时状态（后台管理器为真源）。提供时，回放后仍停在 running/queued 的
	 * 后台卡片按它收口：管理器仍在跟踪 → 用其实时快照；不认识（应用退出/崩溃后批次已不存在、
	 * 终态通知从未落盘）→ 收口为 aborted，避免卡片永久转圈并把父会话永久排除出 GC。
	 * 未提供时原样投影（子会话摘要等纯投影场景）。
	 */
	resolveBackgroundBatch?: (runId: string) => PerchoSubagentNotificationDetails | null;
}

export function toBranchSessionMessages(
	branch: readonly SessionEntry[],
	opts?: BranchSessionMessagesOptions,
): SessionMessage[] {
	// 摊平成「消息 + 压缩标记」混合流后再走 toSessionMessages：toolResult 靠 toolCallId 配对，
	// 标记插在中间不影响回填；assignEntryIds 只认 user/assistant，自动跳过标记
	// SDK 重试/恢复会保留失败原文，并用 context_edit(null) 持久省略该次尝试：
	// 只影响最终错误卡判定，不把上下文投影的删改应用到完整 UI 历史。
	const omitted = new Set<string>();
	for (const entry of branch) {
		if (entry.type !== "context_edit") continue;
		if (entry.replacement === null) omitted.add(entry.targetId);
		else omitted.delete(entry.targetId);
	}
	const raw: unknown[] = [];
	for (const entry of branch) {
		if (entry.type === "message") raw.push({ ...entry.message, sourceErrorOmitted: omitted.has(entry.id) });
		else if (entry.type === "compaction") raw.push(compactionMarker(entry));
		else if (
			entry.type === "custom_message" &&
			(entry.customType === "subagent-notification" || entry.customType === PERCHO_SUBAGENT_NOTIFICATION_TYPE)
		) {
			raw.push({
				role: "custom",
				customType: entry.customType,
				content: entry.content,
				details: entry.details,
			});
		}
	}
	const messages = toSessionMessages(raw);
	assignEntryIds(messages, branch);
	if (opts?.resolveBackgroundBatch) settleBackgroundRuns(messages, opts.resolveBackgroundBatch);
	return messages;
}

function settleBackgroundRuns(
	messages: SessionMessage[],
	resolve: NonNullable<BranchSessionMessagesOptions["resolveBackgroundBatch"]>,
): void {
	for (const message of messages) {
		if (message.role !== "subagent") continue;
		// 每个批次只查一次真源：同一 runId 的多个槽位共享同一份实时快照
		const pending = new Set<string>();
		for (const run of message.runs) {
			if (run.background && run.runId && (run.status === "running" || run.status === "queued")) {
				pending.add(run.runId);
			}
		}
		if (pending.size === 0) continue;
		let runs = message.runs;
		for (const runId of pending) {
			const live = resolve(runId);
			if (live) {
				runs = applyPerchoSubagentNotification(runs, live) ?? runs;
				continue;
			}
			runs = runs.map((item) =>
				item.runId === runId && (item.status === "running" || item.status === "queued")
					? { ...item, status: "aborted" as const }
					: item,
			);
		}
		message.runs = runs;
	}
}

/** compaction entry → 回放标记（entry timestamp 是 ISO 串，SessionMessage 用 ms；坏值退化成当前时刻） */
function compactionMarker(entry: Extract<SessionEntry, { type: "compaction" }>): RawMessage {
	const parsed = entry.timestamp ? Date.parse(entry.timestamp) : Number.NaN;
	return {
		role: "compaction",
		timestamp: Number.isNaN(parsed) ? Date.now() : parsed,
		...(entry.summary ? { summary: entry.summary } : {}),
		...(typeof entry.tokensBefore === "number" ? { tokensBefore: entry.tokensBefore } : {}),
	};
}

/**
 * pi 消息 → 中立 SessionMessage 列表。
 * toolResult 消息单独出现（带 toolCallId），把输出回填到对应工具卡片。
 */
export function toSessionMessages(rawMessages: readonly unknown[]): SessionMessage[] {
	const out: SessionMessage[] = [];
	const toolById = new Map<string, SessionToolCall>();
	for (const raw of rawMessages as RawMessage[]) {
		if (raw.role === "custom" && raw.customType === PERCHO_SUBAGENT_NOTIFICATION_TYPE) {
			const notif = parsePerchoSubagentNotification(raw.details);
			if (notif) {
				for (let i = out.length - 1; i >= 0; i--) {
					const candidate = out[i];
					if (candidate?.role !== "subagent") continue;
					const runs = applyPerchoSubagentNotification(candidate.runs, notif);
					if (runs) {
						candidate.runs = runs;
						break;
					}
				}
			}
			continue;
		}
		// pi-subagents 后台完成通知（custom 消息）：不产气泡，只把更早那条仍标着"运行中"的
		// 子代理消息收尾。历史行没有 toolCallId 键，只能按通知里的 <task-id>（agentId）匹配。
		if (raw.role === "custom" && raw.customType === "subagent-notification") {
			const content = typeof raw.content === "string" ? raw.content : blockText(raw.content);
			const notif = parseSubagentNotification(content);
			if (notif) {
				for (let i = out.length - 1; i >= 0; i--) {
					const candidate = out[i];
					if (candidate?.role !== "subagent") continue;
					const runs = applySubagentNotification(candidate.runs, notif);
					if (runs) {
						candidate.runs = runs;
						break;
					}
				}
			}
			continue;
		}
		if (raw.role === "compaction") {
			// 历史回放的压缩分割线（实时路径由 compaction_start/end 事件产生）
			out.push({
				role: "compaction",
				timestamp: raw.timestamp ?? Date.now(),
				...(raw.summary ? { summary: raw.summary } : {}),
				...(typeof raw.tokensBefore === "number" ? { tokensBefore: raw.tokensBefore } : {}),
			});
			continue;
		}
		if (raw.role === "user") {
			const { sourceText, document, invocation, text } = deriveUserMessage(raw);
			out.push({
				role: "user",
				text,
				...(document ? { document, sourceText } : {}),
				thinking: "",
				tools: [],
				images: blockImages(raw.content),
				timestamp: raw.timestamp ?? Date.now(),
				...(invocation ? { skill: { name: invocation.name, args: invocation.args }, sourceText } : {}),
			});
			continue;
		}
		if (raw.role === "assistant") {
			const content = Array.isArray(raw.content) ? raw.content : [];
			const toolBlocks = blockToolCalls(content);
			const tools = toolBlocks.map((b) => b.tool);
			for (const tool of tools) toolById.set(tool.id, tool);
			const text = blockText(raw.content);
			const generation = modelGenerationStats(raw);
			const errorFields = {
				...(raw.stopReason ? { stopReason: raw.stopReason } : {}),
				...(raw.stopReason === "error" && raw.sourceErrorOmitted === true ? { errorOmitted: true } : {}),
				...(typeof raw.errorMessage === "string" && raw.errorMessage.length > 0
					? { errorMessage: raw.errorMessage }
					: {}),
			};
			// 正文后的工具（块序在首个 text 块之后，同 turn 内 text→toolCall 交错）：拆成独立 meta 消息
			// 排在正文消息之后，与 renderer finalizeStreaming 的拆分一致——否则渲染时会被倒挂到正文上方
			const textIndex = content.findIndex((c) => c?.type === "text" && c.text);
			const postBlocks = text && textIndex >= 0 ? toolBlocks.filter((b) => b.index > textIndex) : [];
			if (postBlocks.length > 0) {
				const preTools = toolBlocks.filter((b) => b.index < textIndex).map((b) => b.tool);
				const timestamp = raw.timestamp ?? Date.now();
				if (text || preTools.length > 0) {
					out.push({
						role: "assistant",
						text,
						thinking: blockThinking(content),
						tools: preTools,
						...(generation ? { generation } : {}),
						images: [],
						timestamp,
					});
				}
				out.push({
					role: "assistant",
					text: "",
					thinking: "",
					tools: postBlocks.map((b) => b.tool),
					generation: null,
					images: [],
					timestamp,
					...errorFields,
				});
				continue;
			}
			const message: SessionMessage = {
				role: "assistant",
				text,
				thinking: blockThinking(content),
				tools,
				...(generation ? { generation } : {}),
				images: [],
				timestamp: raw.timestamp ?? Date.now(),
				...errorFields,
			};
			// 真实空回复也是请求：保留未知统计载体，避免缺失请求被跳过后误显整轮均速（#173）。
			// 无内容的 assistant 不生成可见行；错误卡仍按 stopReason/errorMessage 派生。
			out.push(message);
			continue;
		}
		if (raw.role === "toolResult") {
			const tool = raw.toolCallId ? toolById.get(raw.toolCallId) : undefined;
			if (tool) {
				tool.output = blockText(raw.content);
				tool.isError = raw.isError === true;
				// 工具执行结束时刻（entry 自带；轮次计时 deriveTurnTimings 的历史回放数据源）
				if (typeof raw.timestamp === "number") tool.endedAt = raw.timestamp;
				// edit：unified patch 提取进 SessionToolCall.diff（diff 侧栏历史回放数据源；模型不可见）
				if (tool.name === "edit" && !tool.isError) {
					const patch = (raw.details as { patch?: unknown } | undefined)?.patch;
					if (typeof patch === "string" && patch.length > 0) tool.diff = patch;
				}
				// ask_user：问答回执进 SessionToolCall.askUser（聊天记录工具组下方回执卡数据源）
				if (tool.name === ASK_USER_TOOL_NAME) {
					delete tool.askUser;
					const receipt = !tool.isError ? readAskUserReceipt(raw.details) : null;
					if (receipt) tool.askUser = receipt;
				}
				// show_chart：白名单校验后的图表规格进 SessionToolCall.chart（MetaGroup 直接渲染卡片）
				if (tool.name === "show_chart" && !tool.isError) {
					delete tool.chart;
					const chart = readChartDetails(raw.details);
					if (chart) tool.chart = chart;
				}
				// show_image：图片从 details 提取为独立图片消息（紧随其 assistant 消息之后）
				if (tool.name === "show_image" && !tool.isError) {
					const shown = showImageFromDetails(raw.details);
					if (shown) {
						out.push({
							role: "image",
							images: shown.images,
							paths: shown.paths,
							timestamp: raw.timestamp ?? Date.now(),
						});
					}
				}
				// subagent：details 带 results/sessionFile → 独立子代理消息（结构检测，不依赖工具名）
				if (!tool.isError) {
					const runs = extractSubagentRuns(raw.details);
					if (runs) {
						out.push({
							role: "subagent",
							runs,
							timestamp: raw.timestamp ?? Date.now(),
						});
					}
				}
			}
		}
	}
	return out;
}

/**
 * 配对消息与会话树 entry id（assistant 供 fork 定位、user 供撤回定位）：branch 上
 * 同角色消息 entry 按 timestamp 建队列，与上下文消息同序消费；compaction 只截断更早
 * entry，不影响配对。user/assistant 分开建表，避免同 ms 碰撞时串角色。
 * 原地修改 messages 的 entryId 字段。
 */
export function assignEntryIds(messages: SessionMessage[], branch: readonly SessionEntry[]): void {
	const assistantByTimestamp = new Map<number, string[]>();
	const userByTimestamp = new Map<number, string[]>();
	for (const e of branch) {
		if (e.type !== "message") continue;
		const m = e.message as RawMessage;
		if (typeof m.timestamp !== "number") continue;
		const table = m.role === "assistant" ? assistantByTimestamp : m.role === "user" ? userByTimestamp : null;
		if (!table) continue;
		const queue = table.get(m.timestamp);
		if (queue) queue.push(e.id);
		else table.set(m.timestamp, [e.id]);
	}
	for (const message of messages) {
		// 无正文的拆分消息（同 turn 正文后的工具组）不参与配对：无 fork 按钮不消费 entry 队列，
		// 避免挤占后续正文消息的 entryId（同 ms timestamp 碰撞时）
		if (message.role === "assistant") {
			// 空内容但 stopReason==="error" 的失败轮次也要拿权威 entry（重连后重试定位用，#173）
			if (!message.text && message.stopReason !== "error") continue;
			const id = assistantByTimestamp.get(message.timestamp)?.shift();
			if (id) message.entryId = id;
			continue;
		}
		if (message.role === "user") {
			const id = userByTimestamp.get(message.timestamp)?.shift();
			if (id) message.entryId = id;
		}
	}
}
