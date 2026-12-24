import { ASK_USER_TOOL_NAME, readAskUserReceipt } from "../ask-user";
import { readChartDetails } from "../chart";
import { composerDocumentText, readComposerDocument } from "../composer-document";
import { buildStreamGuardUiError, type UiError } from "../errors";
import { modelGenerationStats } from "../model-generation";
import type { ImageInput, SessionEvent } from "../session";
import { readLegacyCompactionPause } from "../session";
import { parseExpandedSkillInvocation } from "../skill-invocation";
import { extractSubagentRuns, SUBAGENT_MAX_CONCURRENCY } from "../subagent";
import {
	applyPerchoSubagentNotification,
	applySubagentNotification,
	PERCHO_SUBAGENT_NOTIFICATION_TYPE,
	parsePerchoSubagentNotification,
	parseSubagentNotification,
} from "../subagent-notification";
import { extractTodos, TODO_TOOL_NAME } from "../todo";
import { projectControlSendFailure } from "./control-errors";
import {
	emptyStreaming,
	extractEditPatch,
	extractExecutionDelta,
	extractShowImage,
	findLastIndex,
	newMessageId,
	newToolKey,
	parseArgs,
	toolNameFromPartial,
	updateThinkingActivity,
	updateToolActivity,
} from "./helpers";
import { buildRoundErrorCard, isLlmErrorRound } from "./llm-errors";
import type {
	CompactionUiState,
	SessionTranscriptState,
	StreamingState,
	SubagentRunUi,
	UIMessage,
	UIToolCall,
} from "./types";

/** 追加一条消息（messages 展开微样板收敛；输入 state 其余字段原样保留） */
function appendMessage(state: SessionTranscriptState, message: UIMessage): SessionTranscriptState {
	return { ...state, messages: [...state.messages, message] };
}

/** 流式容器变换（守卫 + spread 微样板收敛）：无容器/容器未变均返回原 state 引用（no-op 契约） */
function withStreaming(
	state: SessionTranscriptState,
	fn: (streaming: StreamingState) => StreamingState,
): SessionTranscriptState {
	if (!state.streaming) return state;
	const streaming = fn(state.streaming);
	if (streaming === state.streaming) return state;
	return { ...state, streaming };
}

function applySubagentProgress(
	subagentRuns: SubagentRunUi[],
	placement: { start: number; count: number },
	partialResult: unknown,
): SubagentRunUi[] {
	const details = (partialResult as { details?: unknown } | null | undefined)?.details;
	const progress = extractSubagentRuns(details);
	if (!progress) return subagentRuns;
	const next = [...subagentRuns];
	const rawResults = Array.isArray((details as { results?: unknown[] } | undefined)?.results)
		? ((details as { results?: unknown[] }).results ?? [])
		: [];
	const positional = progress.length === placement.count;
	for (let pIdx = 0; pIdx < progress.length; pIdx++) {
		const update = progress[pIdx];
		if (!update) continue;
		const rawItem = rawResults[pIdx] as { status?: unknown } | undefined;
		const hasExplicitStatus = typeof rawItem?.status === "string";
		const index = positional
			? placement.start + pIdx
			: next.findIndex(
					(run, i) =>
						i >= placement.start &&
						i < placement.start + placement.count &&
						((update.sessionFile != null && run.sessionFile === update.sessionFile) ||
							(run.sessionFile == null &&
								run.agent === update.agent &&
								(update.task == null || run.task === update.task))),
				);
		const current = index >= 0 ? next[index] : undefined;
		if (!current) continue;
		next[index] = {
			...current,
			status: hasExplicitStatus ? update.status : current.status,
			...(update.sessionFile ? { sessionFile: update.sessionFile } : {}),
			...(update.thinkingLevel ? { thinkingLevel: update.thinkingLevel } : {}),
			...(update.model ? { model: update.model } : {}),
			...(update.tokens != null ? { tokens: update.tokens } : {}),
			...(update.summary ? { summary: update.summary } : {}),
			...(update.index != null ? { index: update.index } : {}),
		};
	}
	return next;
}

/**
 * 后台子代理完成通知落地：pi-subagents 在每个后台子代理跑完后投递一条 custom 消息
 * （`<task-notification>`，内含 `<tool-use-id>` 与 `<task-id>`），它不会回头更新当初那次
 * Agent 工具的结果——所以派工瞬间立起来的 running 行只能在这里按 id 收尾。已提交的
 * 独立子代理消息（kind=subagent）与正在流式的那批行都要覆盖。
 */
function applySubagentNotificationToState(
	state: SessionTranscriptState,
	content: unknown,
): SessionTranscriptState {
	const notif = parseSubagentNotification(content);
	if (!notif) return state;
	let touched = false;
	const messages = state.messages.map((message) => {
		if (message.kind !== "subagent") return message;
		const runs = applySubagentNotification(message.runs, notif, (run) => run.key);
		if (!runs) return message;
		touched = true;
		return { ...message, runs };
	});
	const streaming = state.streaming;
	const streamRuns =
		streaming && streaming.subagentRuns.length > 0
			? applySubagentNotification(streaming.subagentRuns, notif, (run) => run.key)
			: null;
	if (!touched && !streamRuns) return state;
	return {
		...state,
		messages: touched ? messages : state.messages,
		...(streamRuns && streaming ? { streaming: { ...streaming, subagentRuns: streamRuns } } : {}),
	};
}

function applyPerchoSubagentNotificationToState(
	state: SessionTranscriptState,
	details: unknown,
): SessionTranscriptState {
	const notif = parsePerchoSubagentNotification(details);
	if (!notif) return state;
	let touched = false;
	const messages = state.messages.map((message) => {
		if (message.kind !== "subagent") return message;
		const runs = applyPerchoSubagentNotification(message.runs, notif);
		if (!runs) return message;
		touched = true;
		return { ...message, runs };
	});
	const streaming = state.streaming;
	const streamRuns =
		streaming && streaming.subagentRuns.length > 0
			? applyPerchoSubagentNotification(streaming.subagentRuns, notif)
			: null;
	if (!touched && !streamRuns) return state;
	return {
		...state,
		messages: touched ? messages : state.messages,
		...(streamRuns && streaming ? { streaming: { ...streaming, subagentRuns: streamRuns } } : {}),
	};
}

/** 按 toolCallId 定点补丁工具条目（无命中原样返回） */
/**
 * 从一条 toolResult 推出图表投影：`chart` 为 null 表示「要清掉旧图表」（失败或规格非法）。
 * 非 show_chart 返回 null（不动）。
 */
function chartPatchFrom(result: unknown): { id: string; chart: unknown | null } | null {
	if (!result || typeof result !== "object") return null;
	const raw = result as { toolCallId?: unknown; toolName?: unknown; isError?: unknown; details?: unknown };
	if (raw.toolName !== "show_chart" || typeof raw.toolCallId !== "string") return null;
	return { id: raw.toolCallId, chart: raw.isError === false ? readChartDetails(raw.details) : null };
}

/** 把图表投影落到工具上：成功写 chart，失败/非法清掉旧 chart（不能保留上一次的成功图） */
function withChartPatch<T extends { chart?: unknown }>(tool: T, chart: unknown | null): T {
	const { chart: _previous, ...rest } = tool;
	return (chart ? { ...rest, chart } : rest) as T;
}

function patchStreamingTool(
	tools: UIToolCall[],
	toolCallId: string,
	patch: (tool: UIToolCall) => UIToolCall,
): UIToolCall[] {
	return tools.map((t) => (t.id === toolCallId ? patch(t) : t));
}

/** message_update 二级分派：流式容器内文本/思考/工具调用增量（无容器分支由 withStreaming 守卫） */
/** message_update 的载荷（SDK 流式增量事件） */
type AssistantStreamEvent = Extract<SessionEvent, { type: "message_update" }>["assistantMessageEvent"];

function applyAssistantMessageUpdate(streaming: StreamingState, e: AssistantStreamEvent): StreamingState {
	switch (e.type) {
		case "text_delta": {
			const text = streaming.text + e.delta;
			return {
				...streaming,
				text,
				// 首个非空正文块位置 = 正文起点锚
				textBlockIndex: text ? (streaming.textBlockIndex ?? e.contentIndex) : null,
			};
		}
		case "thinking_delta":
			return {
				...streaming,
				thinking: streaming.thinking + e.delta,
				activity: updateThinkingActivity(streaming.activity, e.contentIndex, (text) => text + e.delta),
			};
		case "toolcall_start": {
			const name = toolNameFromPartial(e.partial, e.contentIndex);
			const tools = [
				...streaming.tools,
				{
					key: newToolKey(),
					id: "",
					name,
					args: "",
					output: "",
					state: "running" as const,
					blockIndex: e.contentIndex,
				},
			];
			return {
				...streaming,
				tools,
				toolByContentIndex: {
					...streaming.toolByContentIndex,
					[e.contentIndex]: tools.length - 1,
				},
				activeToolIndex: tools.length - 1,
				activity: [
					...streaming.activity,
					{ id: `c${e.contentIndex}`, kind: "tool" as const, name, args: "" },
				],
			};
		}
		case "toolcall_delta": {
			const tools = [...streaming.tools];
			const idx =
				streaming.toolByContentIndex[e.contentIndex] ??
				(streaming.activeToolIndex >= 0 ? streaming.activeToolIndex : tools.length - 1);
			const tool = tools[idx];
			if (!tool) return streaming;
			tools[idx] = { ...tool, args: tool.args + e.delta };
			return {
				...streaming,
				tools,
				activity: updateToolActivity(streaming.activity, e.contentIndex, (a) => a + e.delta),
			};
		}
		case "toolcall_end": {
			const tools = [...streaming.tools];
			const idx =
				streaming.toolByContentIndex[e.contentIndex] ??
				(streaming.activeToolIndex >= 0 ? streaming.activeToolIndex : tools.length - 1);
			const target = idx >= 0 ? idx : tools.findIndex((t) => t.id === e.toolCall.id);
			const tool = tools[target];
			if (!tool) return streaming;
			const args = parseArgs(e.toolCall.arguments);
			tools[target] = {
				...tool,
				id: e.toolCall.id,
				name: e.toolCall.name || tool.name,
				args,
			};
			const activity = streaming.activity.map((entry) =>
				entry.id === `c${e.contentIndex}` && entry.kind === "tool"
					? { ...entry, name: e.toolCall.name || entry.name, args }
					: entry,
			);
			return { ...streaming, tools, activity, activeToolIndex: -1 };
		}
		default:
			return streaming;
	}
}

function finalizeStreaming(state: SessionTranscriptState, response?: unknown): SessionTranscriptState {
	const { streaming, messages } = state;
	if (!streaming) return state;
	const hasResponse = (response as { role?: unknown } | undefined)?.role === "assistant";
	const generation = modelGenerationStats(response);
	// 子代理运行：排在 assistant 消息之后落地（对齐历史回放顺序）
	const subagents: UIMessage[] =
		streaming.subagentRuns.length > 0
			? [
					{
						kind: "subagent",
						id: newMessageId(),
						runs: streaming.subagentRuns,
						timestamp: Date.now(),
					},
				]
			: [];
	// show_image 缓冲图片：排在 assistant 消息之后落地（对齐历史回放的 toolResult 顺序）
	const images: UIMessage[] = streaming.pendingImages.map((img) => ({
		kind: "image",
		id: newMessageId(),
		images: img.images,
		paths: img.paths,
		timestamp: Date.now(),
	}));
	const hasContent = streaming.text.length > 0 || streaming.thinking.length > 0 || streaming.tools.length > 0;
	// 真实空回复也保留统计载体；未知用量不能被悄悄跳过，否则会把部分请求误算成整轮。
	if (!hasContent && !hasResponse) {
		return images.length > 0 || subagents.length > 0
			? { ...state, messages: [...messages, ...subagents, ...images], streaming: null }
			: { ...state, streaming: null };
	}
	// 正文后到达的工具（同 turn 内 text→toolCall 交错，如“任务完成，清空列表”+todo clear）：
	// 拆成独立 meta 消息排在正文消息之后——否则渲染时会被倒挂到正文上方并进前一个折叠组（时序反转）。
	// thinking 恒归正文前组（provider 的 thinking 块总在 text 之前）；与 backend 历史回放的拆分保持一致
	const textIdx = streaming.textBlockIndex;
	const postTools = textIdx == null ? [] : streaming.tools.filter((t) => (t.blockIndex ?? 0) > textIdx);
	const preTools =
		textIdx == null ? streaming.tools : streaming.tools.filter((t) => (t.blockIndex ?? 0) < textIdx);
	const assistantMessages: UIMessage[] = [];
	if (streaming.text || streaming.thinking || preTools.length > 0 || hasResponse) {
		assistantMessages.push({
			kind: "assistant",
			// 复用流式容器预生成的 id（key 稳定 → 不 remount，见 StreamingState.id 注释）
			id: streaming.id,
			...(generation ? { generation } : {}),
			text: streaming.text,
			thinking: streaming.thinking,
			tools: preTools,
			timestamp: Date.now(),
		});
	}
	if (postTools.length > 0) {
		assistantMessages.push({
			kind: "assistant",
			id: newMessageId(),
			text: "",
			thinking: "",
			tools: postTools,
			generation: null,
			timestamp: Date.now(),
		});
	}
	return {
		...state,
		messages: [...messages, ...assistantMessages, ...subagents, ...images],
		streaming: null,
	};
}

/** 错误卡落地 + 清 pending（agent_end 最终失败 / agent_settled 竞底 / guard trip 共用） */
function commitLlmErrorCard(state: SessionTranscriptState, error: UiError): SessionTranscriptState {
	return {
		...state,
		pendingLlmError: null,
		messages: [
			...state.messages,
			{ kind: "error" as const, id: newMessageId(), text: "", timestamp: error.timestamp, error },
		],
	};
}

/**
 * reducer 处理的顶层事件类型清单（与 reduceEvent switch 分支一一对应；
 * LAN sanitize 白名单等下游从这里派生，加测试断言防漂移——见 transcript reducer 测试）。
 */
export const REDUCED_EVENT_TYPES = [
	"agent_start",
	"agent_end",
	"agent_settled",
	"turn_start",
	"turn_end",
	"message_start",
	"message_update",
	"tool_execution_start",
	"tool_execution_update",
	"tool_execution_end",
	"queue_update",
	"compaction_start",
	"compaction_end",
	"compaction_pause",
	"subagent_mutex",
	"auto_retry_start",
	"auto_retry_end",
	"stream_guard_tripped",
	"message_control_update",
	"subagent_background_update",
] as const;

export type ReducedEventTypeName = (typeof REDUCED_EVENT_TYPES)[number];

/**
 * pi 事件 → UI 状态 reducer。
 * 事件经 IPC 原样转发（AgentSessionEvent），本函数纯函数化应用。
 */
export function reduceEvent(state: SessionTranscriptState, event: SessionEvent): SessionTranscriptState {
	switch (event.type) {
		case "subagent_background_update": {
			return applyPerchoSubagentNotificationToState(state, event.notification);
		}
		case "stream_guard_tripped": {
			// 熔断显形：warning 卡（含 verdict detail）；同轮 pending 的 LLM 错误卡不再落（熔断卡是唯一解释）
			// 先 finalize 再落卡——熔断发生在流式中途（message_update 触发），partial 正文必须先固化在卡前
			const card = buildStreamGuardUiError(event.verdict);
			const final = finalizeStreaming(state);
			return appendMessage(
				{ ...final, pendingLlmError: null },
				{
					kind: "error" as const,
					id: newMessageId(),
					text: "",
					timestamp: card.timestamp,
					error: card,
				},
			);
		}
		case "subagent_mutex": {
			// 同一扩展的通知只保留一条：每次 openSession 都会重发互斥事件，而 loadHistory 会保留系统通知
			if (
				state.messages.some(
					(message) => message.kind === "system" && message.mutex?.extensionPath === event.extensionPath,
				)
			)
				return state;
			return appendMessage(state, {
				kind: "system" as const,
				id: newMessageId(),
				text: "",
				timestamp: Date.now(),
				mutex: { extensionPath: event.extensionPath, tools: event.tools },
			});
		}
		case "agent_start":
			return {
				...state,
				// 任何新 run 都使旧失败失效，即使随后立即取消、没有可见正文也不能复用旧卡。
				messages: state.messages.map((message) => {
					if (message.kind !== "error" || !message.error.retryTarget) return message;
					const { retryTarget: _target, ...error } = message.error;
					return { ...message, error };
				}),
				phase: "streaming",
				agentActive: true,
				streaming: emptyStreaming(),
				// 新 run 开工：上一 run 的定格戳作废（防旧戳被 max 到新轮）
				runEndedAt: undefined,
			};
		case "turn_start": {
			// 每轮新的 assistant 消息（多轮工具循环）前重置累积容器并回到 streaming；
			// 上一轮内容已由 turn_end 提交，否则后续 message_update/tool_execution_* 会被丢弃
			return {
				...state,
				phase: "streaming",
				streaming: emptyStreaming(),
			};
		}
		case "message_start": {
			{
				// 兜底：tool_execution_end 丢失时，toolResult 消息本身也带 details，据此补/清图表
				const patch = chartPatchFrom(event.message);
				if (patch) {
					const current = state.streaming;
					if (current) {
						return {
							...state,
							streaming: {
								...current,
								tools: patchStreamingTool(current.tools, patch.id, (t) => withChartPatch(t, patch.chart)),
							},
						};
					}
				}
			}
			// 后台子代理完成通知（pi-subagents 的 custom 消息）：不产气泡，只把对应的
			// running 行收尾成 done/error 并补 token。命中不了就原样返回。
			if (event.message.role === "custom") {
				const custom = event.message as { customType?: unknown; details?: unknown; content?: unknown };
				if (custom.customType === PERCHO_SUBAGENT_NOTIFICATION_TYPE) {
					return applyPerchoSubagentNotificationToState(state, custom.details);
				}
				return applySubagentNotificationToState(state, event.message.content);
			}
			// 防御：assistant 消息开始但容器不存在时（如 turn_start 缺失）补建
			if (event.message.role === "assistant" && !state.streaming) {
				state = {
					...state,
					streaming: emptyStreaming(),
				};
			}
			if (event.message.role !== "user") return state;
			const content = event.message.content;
			const text =
				typeof content === "string"
					? content
					: content
							.filter((c) => c.type === "text")
							.map((c) => (c as { text: string }).text)
							.join("");
			const document = readComposerDocument(event.message);
			const invocation = document ? null : parseExpandedSkillInvocation(text);
			const images: ImageInput[] = Array.isArray(content)
				? content
						.filter((c) => c.type === "image" && (c as { data?: string }).data)
						.map((c) => ({
							data: (c as { data: string }).data,
							mimeType: (c as { mimeType?: string }).mimeType ?? "image/png",
						}))
				: [];
			const message: UIMessage = {
				kind: "user",
				id: newMessageId(),
				text: document ? composerDocumentText(document) : invocation ? (invocation.args ?? "") : text,
				images,
				timestamp: event.message.timestamp ?? Date.now(),
				...(document
					? { document }
					: invocation
						? {
								skill: { name: invocation.name, args: invocation.args },
								sourceText: text,
							}
						: {}),
			};
			// 乐观回显认领：本次发送已本地插了一条同位置气泡（appendOptimisticUserMessage），
			// 权威消息到达就**原位替换**（不追加）——气泡不闪、不重排，缩略图换成权威那版。
			// 判据（对齐上游 #167 簇修复）：权威发布按受理顺序到达；从末尾向前扫，跳过夹入的 system 通知行，
			// 在连续 pending 尾段里认领**最早**那条——暂停后人工恢复会让多个 pending 共存，认最新一条会乱序。
			// 不比较文本：模板/skill 展开会改正文，用户也可能确实连发相同内容。
			// 精确认领优先：托管发送的乐观气泡带 controlMessageId，权威 message_start 同 id 原位替换；
			// id 不匹配的一律不认领（连续两条相同文本也是两条独立消息，绝不按文本碰）
			if (event.controlMessageId) {
				const byId = findLastIndex(
					state.messages,
					(m) => m.kind === "user" && m.pending === true && m.controlMessageId === event.controlMessageId,
				);
				if (byId >= 0) {
					return {
						...state,
						messages: [...state.messages.slice(0, byId), message, ...state.messages.slice(byId + 1)],
					};
				}
				return { ...state, messages: [...state.messages, message] };
			}
			let pendingIndex = -1;
			for (let index = state.messages.length - 1; index >= 0; index--) {
				const candidate = state.messages[index];
				if (candidate?.kind !== "user") continue;
				if (!candidate.pending) break;
				pendingIndex = index;
			}
			if (pendingIndex >= 0) {
				return {
					...state,
					messages: [
						...state.messages.slice(0, pendingIndex),
						message,
						...state.messages.slice(pendingIndex + 1),
					],
				};
			}
			return { ...state, messages: [...state.messages, message] };
		}
		case "message_update": {
			const update = event.assistantMessageEvent;
			// 开始请求不代表恢复；收到有效思考或正文后才撤下重试提示。
			if (
				state.retrying &&
				(update.type === "text_delta" || update.type === "thinking_delta") &&
				update.delta.trim().length > 0
			) {
				state = { ...state, retrying: null };
			}
			return withStreaming(state, (streaming) =>
				applyAssistantMessageUpdate(streaming, event.assistantMessageEvent),
			);
		}
		case "tool_execution_start":
			return withStreaming(state, (streaming) => {
				// subagent：单代理或 parallel tasks 都从折叠区移出建独立工作中行；
				// management（action）/workflowScript（可能后台）/subagent_wait 不走独立行。
				const startArgs = (event.args ?? {}) as {
					action?: unknown;
					agent?: unknown;
					task?: unknown;
					tasks?: Array<{ agent?: unknown; task?: unknown }>;
				};
				const parallelTasks = Array.isArray(startArgs.tasks) ? startArgs.tasks : [];
				const runInputs =
					event.toolName === "subagent" && startArgs.action == null
						? typeof startArgs.agent === "string"
							? [{ agent: startArgs.agent, task: startArgs.task }]
							: parallelTasks.filter((task) => typeof task.agent === "string")
						: [];
				if (runInputs.length > 0) {
					const start = streaming.subagentRuns.length;
					const runs: SubagentRunUi[] = runInputs.map((input, index) => ({
						key: `${event.toolCallId}:${index}`,
						agent: typeof input.agent === "string" && input.agent.length > 0 ? input.agent : "subagent",
						task: typeof input.task === "string" && input.task.length > 0 ? input.task : undefined,
						status: runInputs.length > 1 && index >= SUBAGENT_MAX_CONCURRENCY ? "queued" : "running",
						...(runInputs.length > 1 ? { index: index + 1 } : {}),
					}));
					// ticker 摘条（spec §9.0）：subagent 不进 Working 预览行——toolcall_start 已在
					// activity 留了 `c${blockIndex}` 条目，移出折叠区时同步摘除
					const removedTool = streaming.tools.find((t) => t.id === event.toolCallId);
					const activity =
						removedTool?.blockIndex != null
							? streaming.activity.filter((a) => a.id !== `c${removedTool.blockIndex}`)
							: streaming.activity;
					return {
						...streaming,
						tools: streaming.tools.filter((t) => t.id !== event.toolCallId),
						activity,
						subagentRuns: [...streaming.subagentRuns, ...runs],
						subagentByToolCallId: {
							...streaming.subagentByToolCallId,
							[event.toolCallId]: { start, count: runs.length },
						},
					};
				}
				return {
					...streaming,
					tools: patchStreamingTool(streaming.tools, event.toolCallId, (t) => ({
						...t,
						state: "running" as const,
					})),
				};
			});
		case "tool_execution_update":
			return withStreaming(state, (streaming) => {
				const delta = extractExecutionDelta(event.partialResult);
				const placement = streaming.subagentByToolCallId[event.toolCallId];
				const subagentRuns = placement
					? applySubagentProgress(streaming.subagentRuns, placement, event.partialResult)
					: streaming.subagentRuns;
				if (!delta && subagentRuns === streaming.subagentRuns) return streaming;
				const rawToolOutputs = delta
					? {
							...streaming.rawToolOutputs,
							[event.toolCallId]:
								(streaming.rawToolOutputs?.[event.toolCallId] ??
									streaming.tools.find((tool) => tool.id === event.toolCallId)?.output ??
									"") + delta,
						}
					: streaming.rawToolOutputs;
				const tools = delta
					? patchStreamingTool(streaming.tools, event.toolCallId, (tool) => ({
							...tool,
							output: rawToolOutputs?.[event.toolCallId] ?? "",
						}))
					: streaming.tools;
				return { ...streaming, tools, rawToolOutputs, subagentRuns };
			});
		case "tool_execution_end": {
			// todo 工具：全量替换会话任务列表（含空数组=清空）。不随 turn_end 清理、
			// 不被 loadHistory 重置 —— 在 streaming 守卫之前处理，容错无流式容器的情况
			let next = state;
			if (event.toolName === TODO_TOOL_NAME && !event.isError) {
				const todos = extractTodos((event.result as { details?: unknown } | null | undefined)?.details);
				if (todos) next = { ...state, todos };
			}
			const streaming = next.streaming;
			if (!streaming) return next;
			const extracted = extractSubagentRuns(
				(event.result as { details?: unknown } | null | undefined)?.details,
			);
			const placement = streaming.subagentByToolCallId[event.toolCallId];
			if (placement !== undefined || (extracted && extracted.length > 0)) {
				// 独立子代理行：已知占位更新 / 结构检测兜底；一次调用可有多个子代理（fanout）
				const start = placement?.start ?? streaming.subagentRuns.length;
				const count = placement?.count ?? 0;
				const before = streaming.subagentRuns.slice(0, start);
				const after = placement ? streaming.subagentRuns.slice(start + count) : [];
				const placeholders = placement ? streaming.subagentRuns.slice(start, start + count) : [];
				const runs: SubagentRunUi[] =
					extracted && extracted.length > 0
						? extracted.map((run, index) => ({ ...run, key: `${event.toolCallId}:${index}` }))
						: placeholders.map((placeholder) => ({
								key: placeholder.key,
								agent: placeholder.agent,
								task: placeholder.task,
								status: event.isError ? ("error" as const) : ("done" as const),
							}));
				// ticker 摘条（兑底分支同 spec §9.0）：start 未建占位时工具仍在折叠区/activity 里
				const endedTool = streaming.tools.find((t) => t.id === event.toolCallId);
				const activity =
					endedTool?.blockIndex != null
						? streaming.activity.filter((a) => a.id !== `c${endedTool.blockIndex}`)
						: streaming.activity;
				return {
					...next,
					streaming: {
						...streaming,
						tools: streaming.tools.filter((t) => t.id !== event.toolCallId),
						activity,
						subagentRuns: [...before, ...runs, ...after],
					},
				};
			}
			// edit 工具成功 → 存 unified patch（turn-diff chip / diff 侧栏数据源）
			const editPatch = event.toolName === "edit" && !event.isError ? extractEditPatch(event.result) : null;
			// ask_user 成功 → 存问答回执（工具组下方回执卡数据源；报错轮不写）
			const askUserReceipt =
				event.toolName === ASK_USER_TOOL_NAME && !event.isError
					? readAskUserReceipt((event.result as { details?: unknown } | undefined)?.details)
					: null;
			// show_chart → 存白名单校验后的规格；失败/非法要清掉旧图（不能保留上次成功结果）
			const chartPatch =
				event.toolName === "show_chart"
					? chartPatchFrom({
							toolCallId: event.toolCallId,
							toolName: event.toolName,
							isError: event.isError,
							details: (event.result as { details?: unknown } | undefined)?.details,
						})
					: null;
			const tools = patchStreamingTool(streaming.tools, event.toolCallId, (t) =>
				withChartPatch(
					{
						...t,
						state: (event.isError ? "error" : "done") as "error" | "done",
						// 执行结束时刻（轮次计时 deriveTurnTimings 的结束分量）
						endedAt: Date.now(),
						...(editPatch ? { diff: editPatch } : {}),
						...(askUserReceipt ? { askUser: askUserReceipt } : {}),
					},
					chartPatch ? chartPatch.chart : null,
				),
			);
			// show_image：图片先入 pendingImages 缓冲，turn_end 固化时排在 assistant 消息之后
			const shown = event.toolName === "show_image" && !event.isError ? extractShowImage(event.result) : null;
			return {
				...next,
				streaming: {
					...streaming,
					tools,
					pendingImages: shown ? [...streaming.pendingImages, shown] : streaming.pendingImages,
				},
			};
		}
		case "auto_retry_start":
			// 自动重试瞬时状态行（不落卡；成功恢复不留痕，最终失败由 turn_end/agent_end 落卡）
			return {
				...state,
				retrying: { attempt: event.attempt, maxAttempts: event.maxAttempts, delayMs: event.delayMs },
			};
		case "auto_retry_end":
			return { ...state, retrying: null };
		case "turn_end": {
			let final = finalizeStreaming({ ...state, phase: "idle" }, event.message);
			// 终态补齐：tool_call_end 丢了也要按 toolResults 把图表补进已固化的消息
			const toolResults = (event as { toolResults?: unknown }).toolResults;
			if (Array.isArray(toolResults) && toolResults.length > 0) {
				const patches = toolResults
					.map(chartPatchFrom)
					.filter((p): p is { id: string; chart: unknown | null } => !!p);
				if (patches.length > 0) {
					final = {
						...final,
						messages: final.messages.map((message) =>
							message.kind === "assistant"
								? {
										...message,
										tools: message.tools.map((tool) => {
											const patch = patches.find((p) => p.id === tool.id);
											return patch ? withChartPatch(tool, patch.chart) : tool;
										}),
									}
								: message,
						),
					};
				}
			}
			// LLM 错误轮：不当场落卡，挂 pending 等 agent_end 的 willRetry 判定（决策 D1：
			// SDK 每个 retry 轮都发 turn_end(error)，只有最终失败才落卡；判定与 replay 路径
			// 共用 isLlmErrorRound——live/replay 唯一事实源，llm-errors.ts）
			const message = event.message as {
				role?: unknown;
				stopReason?: unknown;
				errorMessage?: unknown;
				timestamp?: number;
			};
			if (isLlmErrorRound(message)) {
				return {
					...final,
					pendingLlmError: buildRoundErrorCard({ ...message, entryId: event.retryEntryId }),
				};
			}
			return final;
		}
		case "agent_end": {
			const final = finalizeStreaming({
				...state,
				phase: event.willRetry ? "streaming" : "idle",
				// willRetry 还会继续 → 保持工作中；否则 run 结束（含中止）
				agentActive: event.willRetry ? state.agentActive : false,
				// run 真正终结（非重试中）才盖定格戳：agent_end 晚于最后一条消息落地，
				// 取 max 后保证计时单调不回退
				...(event.willRetry ? {} : { runEndedAt: Date.now() }),
			});
			// 决策 D1：willRetry=true → 继续重试，丢弃本轮的 pending 错误卡；
			// willRetry=false → 最终失败，落卡（位置 = 该轮 assistant 消息之后）
			if (final.pendingLlmError && !event.willRetry) return commitLlmErrorCard(final, final.pendingLlmError);
			return final.pendingLlmError ? { ...final, pendingLlmError: null } : final;
		}
		case "agent_settled": {
			// 竞赛路径竞底：agent_end 缺失时（异常流）pending 仍要落卡，不留隐患。
			// 正常路径 agent_end 已处理（willRetry=false 落卡 / true 丢弃），此处 pending 恒为 null，零成本检查
			const final = finalizeStreaming({
				...state,
				phase: "idle",
				agentActive: false,
				retrying: null,
				runEndedAt: Date.now(),
			});
			return final.pendingLlmError ? commitLlmErrorCard(final, final.pendingLlmError) : final;
		}
		case "message_control_update": {
			// 失败回执：与 preflight_failed 响应共用同一纯投影（稳定卡身份、精确摘气泡、快照同步）
			const receipt = event.receipt;
			if (receipt?.status === "failed") {
				return projectControlSendFailure(state, {
					snapshot: event.snapshot,
					messageId: receipt.messageId,
					requestId: receipt.requestId,
					error: receipt.error,
				}).state;
			}
			// 快照投影：runtimeId 已钉住时旧实例事件一律拒收；同实例 revision 单调（迟到的旧快照不覆盖）
			const snap = event.snapshot;
			if (state.controlRuntimeId && snap.runtimeId !== state.controlRuntimeId) return state;
			if (
				state.control &&
				snap.runtimeId === state.control.runtimeId &&
				snap.revision < state.control.revision
			)
				return state;
			return {
				...state,
				control: snap,
				controlRuntimeId: snap.runtimeId,
			};
		}
		case "queue_update":
			// SDK 整组下发（steering 桌面端不用）；投递/清空都由 SDK 侧触发后推新数组
			return { ...state, followUpQueue: [...event.followUp] };
		case "compaction_pause": {
			// 仅旧事件：暂停 = 本轮已停下，除记录暂停态外还要清掉忙碌与重试投影。
			// 不动 `control`：它是投递快照的另一条来源，由 message_control_update 自己维护。
			const pause = readLegacyCompactionPause(event.pause);
			return pause
				? {
						...state,
						compactionPause: pause,
						compacting: false,
						phase: "idle",
						agentActive: false,
						retrying: null,
					}
				: { ...state, compactionPause: null };
		}
		case "compaction_start": {
			const pending: UIMessage = {
				kind: "system",
				id: `compaction-${Date.now()}-${state.messages.length}`,
				text: "",
				timestamp: Date.now(),
				compact: { status: "running", reason: event.reason },
			};
			return { ...state, compacting: true, messages: [...state.messages, pending] };
		}
		case "compaction_end": {
			// SDK errorMessage 自带 "Compaction failed: " 前缀，与 i18n 的「压缩失败：」重复，剥掉
			const errorMessage = event.errorMessage?.replace(/^Compaction failed:\s*/i, "");
			const info: CompactionUiState = event.aborted
				? { status: "cancelled", reason: event.reason }
				: event.errorMessage
					? { status: "error", reason: event.reason, errorMessage }
					: {
							status: "done",
							reason: event.reason,
							summary: event.result?.summary,
							tokensBefore: event.result?.tokensBefore,
							tokensAfter: event.result?.estimatedTokensAfter,
						};
			// 更新进行中的压缩消息（同一 id），否则追加
			const idx = findLastIndex(
				state.messages,
				(m) => m.kind === "system" && m.compact?.status === "running",
			);
			if (idx >= 0) {
				const messages = state.messages.map((m, i) =>
					i === idx ? ({ ...m, compact: info } as UIMessage) : m,
				);
				return { ...state, compacting: false, messages };
			}
			const entry: UIMessage = {
				kind: "system",
				id: `compaction-${Date.now()}-${state.messages.length}`,
				text: "",
				timestamp: Date.now(),
				compact: info,
			};
			return appendMessage({ ...state, compacting: false }, entry);
		}
		default:
			return state;
	}
}
