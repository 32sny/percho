import { randomUUID } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { Model, ThinkingLevel } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import {
	type AgentSession,
	type AgentSessionEvent,
	type CreateAgentSessionResult,
	createAgentSession,
	type DefaultResourceLoader,
	type ExtensionError,
	getAgentDir,
	hasTrustRequiringProjectResources,
	ModelRuntime,
	ProjectTrustStore,
	type SessionEntry,
	type SessionInfo,
	SessionManager,
	SettingsManager,
	type SettingsManager as SettingsManagerType,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type {
	AvailableModel,
	ChangePendingMessageRequest,
	ChangePendingMessageResult,
	ChannelMessage,
	ChannelProjectGroup,
	ChannelSubscriptionsSnapshot,
	ChannelSummary,
	ComposerDocument,
	ContextManagerMode,
	ContextUsageInfo,
	ControlIdentity,
	ControlResult,
	ControlSnapshot,
	CreateSessionOptions,
	ExtensionDialogRequest,
	ExtensionDialogResolved,
	ExtensionDialogRespond,
	ExtensionEditorTextEvent,
	ExtensionNotifyEvent,
	HistoryImageRef,
	ImageInput,
	LoadedResources,
	LoginEventPayload,
	McpConfigListResult,
	McpMutationResult,
	McpServersChangedPayload,
	McpUpsertInput,
	MessageAck,
	MessageSubmitRequest,
	PendingMessageRequest,
	PermissionAnswer,
	PermissionMode,
	PermissionRequest,
	PermissionResolved,
	PromptAck,
	QuotaInfo,
	RecoverPendingMessageResult,
	SessionCloseIntent,
	SessionCloseResult,
	SessionEvent,
	SessionHistoryWindow,
	SessionHoverLiveRun,
	SessionHoverPreviewResult,
	SessionMessage,
	SessionMeta,
	SessionNavigationEntry,
	SessionStats,
	SlashCommandInfo,
	StopMessageControlResult,
	SubagentInfo,
	TrustAnswer,
	TrustRequest,
} from "@percho/shared";
import {
	composerDocumentText,
	extractTodos,
	formatSkillCommand,
	isMcpReconnectable,
	isModelVisible,
	PERCHO_SUBAGENT_NOTIFICATION_TYPE,
	type PerchoSubagentNotificationDetails,
	parseComposerDocument,
	parseExpandedSkillInvocation,
	projectMcpRuntime,
	readComposerDocument,
	TODO_TOOL_NAME,
	type TodoItem,
} from "@percho/shared";
import { prewarmAntigravityProvider } from "./antigravity-prewarm";
import { ChannelSubscriptionRegistry } from "./channel-subscriptions";
import { Emitter } from "./emitter";
import { createLogger } from "./log";
import { importMcpServers, listMcpServers, removeMcpServer, upsertMcpServer } from "./mcp/config-store";
import { McpRuntimeStore } from "./mcp/runtime-store";
import { PackageAdmin } from "./packages/admin";
import { loadPermissionConfig } from "./permissions";
import {
	makePermissionGateExtension,
	type PermissionConfirm,
	type PermissionModeRef,
} from "./permissions/extension";
import { PermissionGate } from "./permissions/gate";
import { walkProjectFiles } from "./project/files";
import { TrustGate } from "./project/trust";
import { ProjectResourceLoader } from "./project/trust-loader";
import { addAllowedPattern, addWorkspaceRoot } from "./project/workspace-store";
import { SessionArchiveStore } from "./session/archive-store";
import {
	composerInputBridge,
	composerQueueDocument,
	composerQueueText,
	decodeComposerTransport,
	projectComposerMessage,
} from "./session/composer-input";
import { slimBulkyEvent, slimMessageUpdate } from "./session/event-slim";
import { ExtensionDialogHost } from "./session/extension-dialog-host";
import {
	HistoryImageStore,
	measureEntryWithoutImageData,
	stripHistoryImages,
} from "./session/history-images";
import { HistoryCursorError, type HistoryPage, SessionHistoryPager } from "./session/history-pager";
import { SessionHydrationGate } from "./session/hydration-gate";
import {
	createMessageControlAdapter,
	failure,
	type MessageControlHandle,
	validateControlledPayload,
} from "./session/message-control";
import {
	blockImages,
	blockText,
	type RawMessage,
	readSessionMessagesFromContent,
	readSessionNameFromContent,
	resolveForkEntryId,
	resolveRecallEntryId,
	toBranchSessionMessages,
} from "./session/messages";
import { moveSessionFile } from "./session/move-session";
import { autoNameSession } from "./session/naming";
import { EventRateTracker } from "./session/rates";
import {
	type EventForwarder,
	type RegisteredSession,
	releaseEntryResources,
	SessionRegistry,
} from "./session/registry";
import { renameSessionFile } from "./session/rename";
import { backendSessionPathKey } from "./session/session-paths";
import { emitSessionShutdown } from "./session/shutdown";
import { KeyedSingleFlight } from "./session/single-flight";
import { StreamGuard } from "./session/stream-guard";
import {
	isOrdinarySessionPath,
	isSubagentSessionPath,
	validateOrdinarySessionFile,
	validateSubagentSessionFile,
	validateUnpersistedOrdinarySessionPlan,
} from "./session/subagent-paths";
import { previewLoadedSession, previewSessionFile } from "./session/title-preview";
import { TraceRecorder } from "./session/trace";
import { SessionTraces } from "./session/traces";
import { buildSessionTranscript, transcriptFileName } from "./session/transcript";
import { makeUiContext } from "./session/ui-context";
import { syncAgentFileField } from "./settings/agent-file-sync";
import {
	codemodeSessionOptions,
	ensureCodemodeActive,
	readCodemodeConfig,
	writeCodemodeEnabled,
	writeCodemodeOnly,
} from "./settings/codemode";
import { LoginService } from "./settings/login";
import { modelDiagnosticMessage } from "./settings/model-diagnostics";
import { ModelPrefsService } from "./settings/model-prefs";
import { makeQuotaService } from "./settings/quota";
import { SettingsService } from "./settings/settings";
import { slashCommandsForLoader, slashCommandsForSession } from "./slash-commands";
import { makeAskUserTool } from "./tools/ask-user";
import {
	appendPost,
	createChannel,
	deleteChannel,
	isChannelClosed,
	isSafeTopic,
	listChannels,
	makeChannelWatchExtension,
	readChannelMessages,
	readChannelWatchEnabled,
	renameChannel,
	writeChannelWatchEnabled,
} from "./tools/channel-watch";
import { makeCompactionGuardExtension } from "./tools/compaction-guard";
import { createCompactionRequestPolicy } from "./tools/compaction-guard/request-policy";
import {
	makeEvapExtension,
	readContextManagerMode,
	reportEvapBatch,
	writeContextManagerMode,
} from "./tools/context-evaporation";
import { makeShowChartTool } from "./tools/show-chart";
import { makeShowImageTool } from "./tools/show-image";
import {
	BackgroundSubagentManager,
	discoverAgents,
	makeSubagentBackgroundTools,
	makeSubagentTool,
	type SubagentRunHandle,
} from "./tools/subagent";
import { applySubagentMutex, resolveSubagentPreferBuiltin } from "./tools/subagent/mutex";
import { makeSubagentRelationsExtension } from "./tools/subagent-relations";
import { makeTodoTool } from "./tools/todo";
import { makeTodoReminderExtension } from "./tools/todo-reminder";
import { makeWebFetchTool } from "./tools/webfetch";
import {
	describeWebSearchStatus,
	makeWebSearchTool,
	readWebSearchConfig,
	type WebSearchStatus,
	writeWebSearchKey,
} from "./tools/websearch";

const log = createLogger("backend");

function projectControlSnapshot(snapshot: ControlSnapshot): ControlSnapshot {
	return {
		...snapshot,
		items: snapshot.items.map((item) => ({
			...item,
			preview: composerQueueText(item.preview),
		})),
	};
}

function projectControlError<T>(result: ControlResult<T>): ControlResult<T> {
	if (result.ok || !result.error.snapshot) return result;
	return {
		ok: false,
		error: {
			...result.error,
			snapshot: projectControlSnapshot(result.error.snapshot),
		},
	};
}

function projectControlResult<T>(result: ControlResult<T>): ControlResult<T> {
	if (!result.ok) return projectControlError(result);
	if (
		!result.value ||
		typeof result.value !== "object" ||
		!("snapshot" in result.value) ||
		!result.value.snapshot
	)
		return result;
	const value = result.value as T & { snapshot: ControlSnapshot };
	return {
		ok: true,
		value: {
			...value,
			snapshot: projectControlSnapshot(value.snapshot),
		} as T,
	};
}

function sanitizeExportedHtml(html: string): string {
	const open = '<script id="session-data" type="application/json">';
	const start = html.indexOf(open);
	if (start < 0) return html;
	const bodyStart = start + open.length;
	const end = html.indexOf("</script>", bodyStart);
	if (end < 0) return html;
	try {
		const data = JSON.parse(Buffer.from(html.slice(bodyStart, end), "base64").toString("utf8")) as {
			entries?: Array<{ type?: string; message?: unknown }>;
		};
		if (!Array.isArray(data.entries)) return html;
		for (const entry of data.entries) {
			if (entry?.type !== "message" || !entry.message) continue;
			const projected = projectComposerMessage(entry.message) as Record<string, unknown>;
			if ("perchoInput" in projected) {
				const { perchoInput: _pi, ...rest } = projected;
				entry.message = rest;
			} else {
				entry.message = projected;
			}
		}
		const encoded = Buffer.from(JSON.stringify(data), "utf8").toString("base64");
		return `${html.slice(0, bodyStart)}${encoded}${html.slice(end)}`;
	} catch {
		return html;
	}
}

/** SessionManager 磁盘枚举项 → SessionMeta（listSessions/listAllSessions 共用） */
function sessionInfoToMeta(
	info: SessionInfo,
	opts: { cwdFallback: string; active: boolean; readOnly?: boolean },
): SessionMeta {
	return {
		sessionId: info.id,
		sessionFile: info.path,
		cwd: info.cwd || opts.cwdFallback,
		name: info.name,
		active: opts.active,
		readOnly: opts.readOnly || undefined,
		messageCount: info.messageCount,
		createdAt: info.created.getTime(),
		modifiedAt: info.modified.getTime(),
	};
}

/**
 * 磁盘目录 ∪ 当前 registry 真实 meta（live 优先）：
 *
 * 会话在首条 user 消息落盘之前只有计划路径（SDK `_hasConversation` 门控），首发失败/未发言的
 * 会话只活在 registry 里。renderer reload 后 `listAllSessions` 必须把它们算进目录，否则
 * 左栏/胶囊/工作区失去入口（目录里没有 = 界面认为它不存在）。
 *
 * 去重双键（任一命中即视为同一条）：sessionId 与**规范化** sessionFile
 * （`backendSessionPathKey`：resolve + 平台词法，Windows 大小写/斜杠别名不重复）。
 * live 版本优先：运行态字段（active/messageCount/name/readOnly…）以 registry 为准；
 * 磁盘项位置保持不变——同一 ID/文件的 live 版本**在原位替换**磁盘 meta（不挪到末尾，
 * 目录顺序不被活跃状态打乱），只有磁盘上完全没有的 live 项才补在末尾。
 */
function mergeLiveSessionMetas(disk: readonly SessionMeta[], live: readonly SessionMeta[]): SessionMeta[] {
	const liveById = new Map(live.map((meta) => [meta.sessionId, meta]));
	const liveByFileKey = new Map<string, SessionMeta>();
	for (const meta of live) {
		if (meta.sessionFile) liveByFileKey.set(backendSessionPathKey(meta.sessionFile), meta);
	}
	const merged: SessionMeta[] = [];
	const emittedIds = new Set<string>();
	const emittedFileKeys = new Set<string>();
	const emittedLive = new Set<SessionMeta>();
	const emit = (meta: SessionMeta) => {
		emittedIds.add(meta.sessionId);
		if (meta.sessionFile) emittedFileKeys.add(backendSessionPathKey(meta.sessionFile));
		merged.push(meta);
	};
	for (const meta of disk) {
		const fileKey = meta.sessionFile ? backendSessionPathKey(meta.sessionFile) : undefined;
		if (emittedIds.has(meta.sessionId) || (fileKey && emittedFileKeys.has(fileKey))) continue;
		// 同一会话的 live 版本（按 ID 或规范化文件键命中）在原磁盘位置替换，双键都记为已发
		const liveMeta = liveById.get(meta.sessionId) ?? (fileKey ? liveByFileKey.get(fileKey) : undefined);
		if (liveMeta) emittedLive.add(liveMeta);
		if (fileKey) emittedFileKeys.add(fileKey);
		emit(liveMeta ?? meta);
	}
	for (const meta of live) {
		if (emittedLive.has(meta)) continue;
		const fileKey = meta.sessionFile ? backendSessionPathKey(meta.sessionFile) : undefined;
		if (emittedIds.has(meta.sessionId) || (fileKey && emittedFileKeys.has(fileKey))) continue;
		emit(meta);
	}
	return merged;
}

/**
 * 真正「还没写过盘」的 SDK 事实：持久化开关仍开、flush 标志仍为 false、内存条目里没有
 * user/assistant 消息（`_hasConversation` 门控）。
 *
 * 不能用「文件不存在」反推未落盘：已落盘后被删的会话 flushed 已为 true，必须拒绝重接。
 * SDK 版本在 package.json 精确锁定；内部字段缺失时按不可辨别处理（保守拒绝）。
 */
function isUnflushedNewSession(sessionManager: SessionManager): boolean {
	// SAFETY: these fields are private SDK runtime probes; their presence is checked before use and missing fields fail closed.
	const probe = sessionManager as unknown as {
		isPersisted?: () => boolean;
		flushed?: boolean;
		_hasConversation?: () => boolean;
	};
	if (probe.isPersisted?.() !== true) return false;
	if (probe.flushed !== false) return false;
	try {
		if (typeof probe._hasConversation === "function") return probe._hasConversation() === false;
		// 退化判据：内存条目里确实没有 conversation（有 conversation 则必然已 flush）
		return !sessionManager
			.getEntries()
			.some(
				(entry) =>
					entry.type === "message" && (entry.message.role === "user" || entry.message.role === "assistant"),
			);
	} catch {
		return false;
	}
}

/** 一次打开/重载会话钉住的分页快照：实例所有权 + 代次 + 已签发图片引用。 */
interface HistorySnapshot {
	owner: RegisteredSession;
	pager: SessionHistoryPager;
	images: HistoryImageStore;
}

export interface PiBackendOptions {
	/** 默认工作目录（createSession 未指定时使用） */
	defaultCwd?: string;
	/** 每会话工具白名单；缺省用 pi 默认（read/bash/edit/write） */
	tools?: string[];
	/** 额外自定义工具 */
	customTools?: ToolDefinition[];
	/** 是否启用权限确认门控（false 时 confirm 直接通过） */
	permissionGates?: boolean;
	/** 是否注册内置权限门控扩展（false 时逐工具规则不生效；用户换用自己的权限扩展时关闭）。permissionGates=false 时强制不注册 */
	permissionExtension?: boolean;
	/** 是否启用项目信任门控（false 时所有项目自动信任，项目资源直接加载；供无人值守场景用） */
	projectTrust?: boolean;
	/** 是否内置 webfetch 工具（默认 true）；传对象可配置 CIDR 放行 */
	webFetch?: boolean | { allowRanges?: string[] };
	/** 内置 subagent 优先于第三方 subagent 扩展（默认 true） */
	subagentPreferBuiltin?: boolean;
	/**
	 * 桌面端集成（Electron 专用；纯 CLI 环境不传）：
	 * appendSystemPrompt = 追加进每次会话系统提示词的段落（如「你运行在 Percho 桌面端，界面可被 UI 插件定制」）；
	 * additionalSkillPaths = 额外技能目录（如随包分发的 percho-ui-plugin skill，描述原生进可用技能清单）。
	 */
	desktopIntegration?: {
		appendSystemPrompt: string[];
		additionalSkillPaths: string[];
	};
	/**
	 * 打开外部链接（官方内置扩展用；桌面端传 `shell.openExternal`）：
	 * 目前是 MCP 的 OAuth 授权页（spec §4.2）。缺省 → 官方内置扩展自行回落到平台默认浏览器。
	 */
	openExternal?: (url: string) => void | Promise<void>;
}

interface SessionReloadReport {
	reloaded: number;
	skipped: { sessionId: string; reason: "streaming" | "compacting" }[];
}

/**
 * PiBackend：pi SDK 的唯一适配层（门面）。不依赖 Electron，
 * 主进程与（未来的）独立 server 均可复用。
 *
 * 领域实现拆在同包模块（各文件单一职责）：
 * - slash-commands.ts     斜杠命令清单（内置/模板/skill/扩展）
 * - session/messages.ts   pi 消息 → SessionMessage 解析与 entryId 配对（fork/recall/回放共用）
 * - packages/admin.ts     社区包安装/卸载/搜索 + 会话热重载
 * - project/trust-loader.ts 两阶段项目资源加载 + 信任决策
 * - session/traces.ts     会话事件 trace 生命周期
 * - emitter.ts            泛型订阅/分发原语（9 套事件管线共用）
 * - settings/quota.ts     opencode-go 套餐额度（TTL 缓存 + 官方 API）
 */
export class PiBackend {
	private readonly registry = new SessionRegistry();
	private readonly sessionDisposals = new WeakMap<RegisteredSession, Promise<void>>();
	private readonly modelSettingWrites = new WeakMap<RegisteredSession, Promise<unknown>>();
	/** open 的 single-flight（key = 规范化绝对路径）：同文件并发 open 共享一次构造（spec D4） */
	private readonly openFlights = new KeyedSingleFlight<SessionMeta>();
	/**
	 * 频道订阅快照仓库（spec §6.1/§6.2 / spec D1）：sessionId → 有效运行态 topic 集，
	 * 由 channel-watch 扩展经 `reportChannelSubscriptions` 维护（只存 topic 名）+ 版本/代次与事件发布。
	 * 查询 IPC：`getChannelSubscriptionSessionIds`（GC 用，按 registry 过滤）与
	 * `getChannelSubscriptions`（单会话快照，**不**过滤 —— 扩展可能早于 registry.add 上报）。
	 */
	private readonly channelSubs = new ChannelSubscriptionRegistry((id) => this.registry.has(id));
	/** 用户级模型可见性与子代理模型偏好（独立于 CLI 共用 settings.json）。readonly 直暴露 */
	readonly modelPrefs = new ModelPrefsService(join(getAgentDir(), "model-prefs.json"), {
		// 设置面板改子代理模型/思考档位时同步改写 agent .md frontmatter（spec subagent-model-sync），
		// 让内置链与 Agent 工具链读同一份模型配置；同步失败仅告警，绝不阻断设置保存。
		onSubagentModelChanged: (agent, modelRef) => this.syncAgentFrontmatter(agent, "model", modelRef),
		onSubagentThinkingChanged: (agent, level) => this.syncAgentFrontmatter(agent, "thinking", level),
	});
	/** 社区包管理（安装/卸载 + 会话热重载）。readonly 直暴露 */
	readonly packages: PackageAdmin;
	private readonly eventEmitter = new Emitter<{ sessionId: string; event: SessionEvent }>();
	private readonly permissionEmitter = new Emitter<PermissionRequest>();
	private readonly permissionResolvedEmitter = new Emitter<PermissionResolved>();
	private readonly trustEmitter = new Emitter<TrustRequest>();
	private readonly loginEmitter = new Emitter<LoginEventPayload>();
	private readonly extensionDialogRequestEmitter = new Emitter<ExtensionDialogRequest>();
	private readonly extensionDialogResolvedEmitter = new Emitter<ExtensionDialogResolved>();
	private readonly extensionNotifyEmitter = new Emitter<ExtensionNotifyEvent>();
	private readonly extensionEditorTextEmitter = new Emitter<ExtensionEditorTextEvent>();
	/** MCP 运行态变化（spec §4.8.1：面板刷新用） */
	private readonly mcpServersChangedEmitter = new Emitter<McpServersChangedPayload>();
	private readonly mcpRuntime = new McpRuntimeStore((inventory) =>
		this.mcpServersChangedEmitter.emit(inventory),
	);
	private readonly mcpOwners = new WeakMap<PermissionModeRef, ReturnType<McpRuntimeStore["owner"]>>();
	private mcpRestartRequired = false;
	private disposed = false;
	/** 项目信任决策记录（~/.pi/agent/trust.json，与 CLI 共享）+ 信任请求门控 */
	private readonly trustStore = new ProjectTrustStore(getAgentDir());
	private readonly archiveStore = new SessionArchiveStore(getAgentDir());
	private readonly trustGate = new TrustGate((req) => this.trustEmitter.emit(req));
	/** 会话事件 trace（JSONL，离线可重放） */
	private readonly traces = new SessionTraces();
	private readonly streamGuard = new StreamGuard();
	private readonly historyGate = new SessionHydrationGate();
	private readonly historyPagers = new Map<string, HistorySnapshot>();
	/**
	 * 频道 watcher 的会话级清理（按 modeRef 键控）。
	 * ❗SDK 的 `dispose()` **不发 `session_shutdown`**（pi 1.0.4），所以 disposeSession 里除了
	 * emit 该事件（见 `session/shutdown.ts`）仍显式调这里 —— 两道都触发时 cleanup 幂等，重复无害。
	 */
	private readonly channelWatchCleanups = new WeakMap<PermissionModeRef, () => void>();
	/** 运行中子代理句柄（供只读检视读取实时内存分支与未落盘打开） */
	private readonly runningSubagents = new Map<string, SubagentRunHandle>();
	/** 内置后台子代理管理器（run_in_background 生命周期与自动唤醒） */
	private readonly backgroundSubagents = new BackgroundSubagentManager();
	/** 历史回放按后台管理器真实状态收口后台卡片（崩溃/退出后遗留的 running 不再永久转圈） */
	private readonly branchMessageOptions = {
		resolveBackgroundBatch: (runId: string) => this.backgroundSubagents.resolveNotification(runId),
	};
	/** 当前正在检视的子代理会话 ID（仅查看时向渲染层转发实时事件） */
	private viewedSubagentId: string | undefined;
	/** 每会话事件速率（60s 窗口；心跳/临终快照数据源） */
	private readonly eventRates = new EventRateTracker();
	private modelRuntime: ModelRuntime | undefined;
	private modelPromise: Promise<ModelRuntime> | undefined;
	private antigravityPrewarmPromise: Promise<void> | undefined;
	/** 设置页（provider/模型/凭证配置）服务 */
	readonly settings = new SettingsService(() => this.getModelRuntime());
	/** opencode-go 套餐额度（TTL 缓存；无 key 返回 null） */
	private readonly quota = makeQuotaService(() => this.getModelRuntime());
	/** provider 交互登录服务（OAuth + api_key 交互，如 Google Vertex），事件经 onLoginEvent 分发 */
	readonly login = new LoginService({
		getRuntime: () => this.getModelRuntime(),
		send: (payload) => this.loginEmitter.emit(payload),
	});
	/** 项目资源两阶段加载 + 信任决策 */
	private readonly projectLoader: ProjectResourceLoader;

	constructor(private readonly options: PiBackendOptions = {}) {
		this.packages = new PackageAdmin({
			reloadIdleSessions: () => this.reloadIdleSessions(undefined),
			defaultCwd: options.defaultCwd,
		});
		this.projectLoader = new ProjectResourceLoader({
			trustStore: this.trustStore,
			ask: (dir, opts) => this.trustGate.ask(dir, opts),
			canAsk: () => this.trustEmitter.size > 0,
			buildExtensions: (cwd, confirm, modeRef) => this.buildExtensionFactories(cwd, confirm, modeRef),
			projectTrust: options.projectTrust,
			desktopIntegration: options.desktopIntegration,
			openUrl: options.openExternal,
		});
	}

	/**
	 * agent .md frontmatter 同步（仅 user 级文件；spec subagent-model-sync）。
	 * 任何异常吞掉降级为 log.warn —— 设置保存永不因 frontmatter 同步失败而失败。
	 */
	private async syncAgentFrontmatter(
		agent: string,
		field: "model" | "thinking",
		value: string | null,
	): Promise<void> {
		// null = 跟随 agent 定义（面板删键）：两链都回退读 frontmatter，动文件反而制造分叉（spec 目标 2）
		if (value === null) return;
		try {
			const result = await syncAgentFileField(getAgentDir(), agent, field, value);
			if (!result.synced && result.reason !== "unchanged") {
				log.warn("agent frontmatter 同步跳过", { agent, field, reason: result.reason });
			}
		} catch (err) {
			log.warn("agent frontmatter 同步失败", { agent, field, err });
		}
	}

	/** 自定义工具 = 调用方传入的 + 内置 webfetch（webFetch:false 关闭）+ show_image + todo + ask_user + subagent */
	private buildCustomTools(
		gate: PermissionGate,
		preferBuiltin: boolean,
		modeRef?: PermissionModeRef,
		getParentSessionId?: () => string | undefined,
	): ToolDefinition[] {
		const tools = [...(this.options.customTools ?? [])];
		const webFetch = this.options.webFetch;
		if (webFetch !== false) {
			tools.push(makeWebFetchTool(typeof webFetch === "object" ? webFetch : undefined));
		}
		tools.push(makeShowImageTool());
		tools.push(makeShowChartTool());
		// 联网搜索：只有配置了 Tavily 凭据才注册（不把永远失败的工具暴露给模型）
		const webSearch = readWebSearchConfig(getAgentDir());
		if (webSearch) tools.push(makeWebSearchTool({ apiKey: webSearch.apiKey }));
		tools.push(makeTodoTool());
		// 内置 ask_user：每会话弹窗宿主按 sessionId 取（取不到 = 非交互会话，工具报错）
		tools.push(makeAskUserTool((sessionId) => this.registry.get(sessionId)?.dialogs));
		if (preferBuiltin) {
			const backgroundBridge = getParentSessionId
				? {
						manager: this.backgroundSubagents,
						getParentSessionId,
						// 中间进度只刷新父会话卡片（不触发新一轮对话、不进 trace）
						onUpdate: (parentSessionId: string, notification: PerchoSubagentNotificationDetails) => {
							this.emitEvent(parentSessionId, { type: "subagent_background_update", notification });
						},
						onComplete: (
							parentSessionId: string,
							notification: PerchoSubagentNotificationDetails,
							reportText: string,
							delivery: { triggerTurn: boolean },
						) =>
							this.deliverBackgroundSubagentNotification(
								parentSessionId,
								notification,
								reportText,
								delivery.triggerTurn,
							),
					}
				: undefined;
			tools.push(
				makeSubagentTool({
					getModelRuntime: () => this.getModelRuntime(),
					getSubagentModel: (agentName) => this.modelPrefs.getSubagentModel(agentName),
					getSubagentThinkingLevel: (agentName) => this.modelPrefs.getSubagentThinking(agentName),
					getPermissionMode: modeRef ? () => modeRef.current : undefined,
					gate,
					traces: this.traces,
					registerRun: (handle) => {
						this.runningSubagents.set(handle.sessionId, handle);
					},
					unregisterRun: (sessionId) => {
						this.runningSubagents.delete(sessionId);
					},
					onEvent: (sessionId, event, abort) => this.emitSubagentEvent(sessionId, event, abort),
					...(backgroundBridge ? { background: backgroundBridge } : {}),
				}),
			);
			if (backgroundBridge) {
				tools.push(...makeSubagentBackgroundTools(backgroundBridge));
			}
		}
		return tools;
	}

	/**
	 * 内置 subagent 执行器是否优先：构造参数（测试/嵌入宿主 override）> model-prefs.json 实时值 > true。
	 * 只影响新会话创建（调用点已 async，故在最早异步点预读一次，避免同步 buildCustomTools 内读盘）。
	 */
	private async subagentPreferBuiltin(): Promise<boolean> {
		return resolveSubagentPreferBuiltin(
			this.options.subagentPreferBuiltin,
			await this.modelPrefs.getSubagentPreferBuiltin(),
		);
	}

	/**
	 * 内置扩展随资源加载器注册（inline factory，不受项目信任影响）。注册序即
	 * context 钩子链序（V2 冒烟实证）：权限门控（无 context 钩子）→ 视觉代理
	 * （image→文本，先文本化）→ 上下文蒸发（基于文本化内容做蒸发决策，
	 * 需保住视觉代理的替换）→ todo-reminder（恢复注入最后，不被压）。
	 * 权限门控受 permissionGates/permissionExtension 开关控制（permissionGates=false
	 * 时 confirm 恒 false，不能注册）；视觉代理 handler 实时读配置，设置页保存后立即
	 * 生效；上下文蒸发默认开启（缺省 mode=evaporation），设置页可切 off，切换 ≤2s
	 * 生效免重开会话；subagent 子会话不加载本工厂——noExtensions，见 runner.ts）。
	 */
	private buildExtensionFactories(
		cwd: string,
		confirm: PermissionConfirm | undefined,
		modeRef?: PermissionModeRef,
	): Array<
		| ReturnType<typeof makeTodoReminderExtension>
		| ReturnType<typeof makeChannelWatchExtension>
		| ReturnType<typeof makeEvapExtension>
		| ReturnType<typeof makeCompactionGuardExtension>
	> {
		const factories: Array<
			| ReturnType<typeof makeTodoReminderExtension>
			| ReturnType<typeof makeChannelWatchExtension>
			| ReturnType<typeof makeEvapExtension>
			| ReturnType<typeof makeCompactionGuardExtension>
		> = [];
		if (this.options.permissionGates !== false && this.options.permissionExtension !== false) {
			// confirm 直接桥到 PermissionGate（携带 kind/suggestDir 元数据，驱动「允许此目录」）；
			// 未提供时扩展自行回退 ctx.ui.confirm（无元数据）；modeRef 同款闭包注入（D1：
			// 按会话内存态，每次 tool_call 实时读，无 modeRef 的调用方如 draft 斜杠命令恒 default）
			factories.push(
				makePermissionGateExtension(getAgentDir(), {
					projectRoot: cwd,
					confirm,
					getMode: () => modeRef?.current ?? "default",
				}),
			);
		}
		// 上下文蒸发（默认开启：缺省 mode=evaporation；钩子实时读派生 mode，
		// 设置页切换后 ≤2s 生效，无需重开会话）。
		// 批次上报双通道：log（快速 grep）+ trace_custom 行（灰度分析脚本直读，
		// reducer 未知类型 no-op，replay-trace.mts 重放安全）
		factories.push(
			makeEvapExtension({
				agentDir: getAgentDir(),
				reporter: (sessionId, batch) => {
					reportEvapBatch(sessionId, batch);
					this.traces.recordCustom(sessionId, "evap_batch", batch);
				},
			}),
		);
		// 摘要输入限制与观测。主动压缩在 wireSession 绑定的请求策略中，不在 settled 启动。
		// 观测双通道：log（快速 grep）+ trace_custom `compaction_guard` 行（reducer 未知类型 no-op）
		factories.push(
			makeCompactionGuardExtension({
				agentDir: getAgentDir(),
				reporter: (sessionId, observation) => {
					this.traces.recordCustom(sessionId, "compaction_guard", observation);
				},
			}),
		);
		// channel-watch 跨会话协作（开关默认开；session_start 检查开关 + trusted 门，
		// 无订阅时零 fs 监听；钩子与蒸发/todo 无语义交互，位置不敏感，放 todo 前）
		// 订阅快照回报给 backend：有有效订阅的会话不被 renderer 自动 GC 卸载（retention）
		factories.push(
			makeChannelWatchExtension({
				agentDir: getAgentDir(),
				cwd,
				onSubscriptionsChanged: (sessionId, topics) => {
					const current = this.registry.get(sessionId);
					if (!current || current.modeRef === modeRef) this.reportChannelSubscriptions(sessionId, topics);
				},
				waitForHistoryReady: (sessionId) => this.historyGate.wait(sessionId),
				isSessionAlive: (sessionId) =>
					modeRef !== undefined && this.registry.get(sessionId)?.modeRef === modeRef,
				onSessionCleanup: (cleanup) => {
					if (modeRef) this.channelWatchCleanups.set(modeRef, cleanup);
				},
			}),
		);
		// todo-reminder 最后：compaction 后恢复注入的任务列表不被上游折叠
		factories.push(makeSubagentRelationsExtension());
		factories.push(makeTodoReminderExtension());
		return factories;
	}

	/**
	 * 扩展绑定（无条件，与权限门逃生舱解耦）：对话框宿主 + mode "rpc"（官方半可用语义，
	 * D9：hasUI=true + 对话框可用 + TUI 专属明确降级）+ onError 接 log/trace。
	 * 子代理 runner 不走这里（子会话用 makeUiContext({}) 纯 no-op）。
	 */
	private async bindSessionExtensions(
		session: AgentSession,
		sessionId: string,
		runSignal?: () => AbortSignal | undefined,
	): Promise<ExtensionDialogHost> {
		const dialogs = new ExtensionDialogHost({
			onRequest: (req) => this.extensionDialogRequestEmitter.emit(req),
			onResolved: (result) => this.extensionDialogResolvedEmitter.emit(result),
		});
		dialogs.bind(sessionId);
		const recordExtensionError = (err: ExtensionError): void => {
			log.error("extension error", sessionId, err);
			try {
				this.traces.recordCustom(sessionId, "extension_error", {
					path: err.extensionPath,
					event: err.event,
					error: err.error,
				});
			} catch {
				// trace 不可用不影响扩展运行
			}
		};
		await session.bindExtensions({
			uiContext: makeUiContext({
				dialogs,
				runSignal,
				onNotify: (message, level, source) => {
					this.extensionNotifyEmitter.emit({ sessionId, extensionPath: source, message, level });
				},
				onEditorText: (text, source) => this.extensionEditorTextEmitter.emit({ sessionId, text, source }),
			}),
			mode: "rpc",
			onError: recordExtensionError,
		});
		return dialogs;
	}

	private async getModelRuntime(): Promise<ModelRuntime> {
		if (this.modelRuntime) return this.modelRuntime;
		if (!this.modelPromise) {
			this.modelPromise = ModelRuntime.create();
		}
		this.modelRuntime = await this.modelPromise;
		return this.modelRuntime;
	}

	setViewedSubagent(sessionId?: string): void {
		this.viewedSubagentId = sessionId;
	}

	private async deliverBackgroundSubagentNotification(
		parentSessionId: string,
		notification: PerchoSubagentNotificationDetails,
		reportText: string,
		triggerTurn: boolean,
	): Promise<void> {
		if (this.disposed) return;
		const entry = this.registry.get(parentSessionId);
		if (!entry || entry.readOnly) return;
		const message = {
			customType: PERCHO_SUBAGENT_NOTIFICATION_TYPE,
			content: reportText,
			display: false,
			details: notification,
		};
		// triggerTurn=false：结果已被 wait/stop 同轮消费，只落盘收尾卡片（SDK 在流式中会延到本轮末尾追加）
		const options = { triggerTurn, deliverAs: "followUp" as const };
		try {
			await entry.session.sendCustomMessage(message, options);
		} catch (error) {
			log.warn("background subagent notification delivery failed, retrying once", {
				parentSessionId,
				runId: notification.runId,
				error: error instanceof Error ? error.message : String(error),
			});
			await new Promise((resolve) => setTimeout(resolve, 300));
			if (this.disposed || this.registry.get(parentSessionId) !== entry) return;
			try {
				await entry.session.sendCustomMessage(message, options);
			} catch (retryError) {
				log.error("background subagent notification delivery failed after retry", {
					parentSessionId,
					runId: notification.runId,
					error: retryError instanceof Error ? retryError.message : String(retryError),
				});
			}
		}
	}

	private findRunningSubagentByFile(filePath: string): SubagentRunHandle | undefined {
		const target = backendSessionPathKey(filePath);
		for (const handle of this.runningSubagents.values()) {
			if (handle.sessionFile && backendSessionPathKey(handle.sessionFile) === target) {
				return handle;
			}
		}
		return undefined;
	}

	private emitSubagentEvent(sessionId: string, event: AgentSessionEvent, abort: () => Promise<void>): void {
		this.emitEvent(sessionId, event, {
			forward: this.viewedSubagentId === sessionId && this.registry.has(sessionId),
			recordTrace: false,
			abort,
		});
	}

	private emitEvent(
		sessionId: string,
		event: SessionEvent,
		opts?: { forward?: boolean; recordTrace?: boolean; abort?: () => Promise<void> },
	): void {
		this.eventRates.tick(sessionId);
		if (event.type === "message_start" || event.type === "message_end") {
			event = { ...event, message: projectComposerMessage(event.message) };
		} else if (event.type === "agent_end") {
			event = { ...event, messages: event.messages.map(projectComposerMessage) };
		}
		if (
			event.type === "turn_end" &&
			event.message.role === "assistant" &&
			event.message.stopReason === "error"
		) {
			// message_end 已持久化；只给转发副本加定位，不改 SDK 消息或磁盘内容。
			const terminal = this.registry
				.get(sessionId)
				?.session.sessionManager.getBranch()
				.findLast((entry) => entry.type === "message");
			if (
				terminal?.type === "message" &&
				terminal.message.role === "assistant" &&
				terminal.message.timestamp === event.message.timestamp
			)
				event = { ...event, retryEntryId: terminal.id };
		}
		// 会话标题全量落一行日志（决策 7：不截断）：用户拿 UI 里看到的标题（含自动命名的 …）
		// 能直接 grep 主日志定位会话，不再只靠 prompt 行的 120 字符截断
		if (event.type === "session_info_changed") log.info("session renamed", sessionId, { name: event.name });
		// message_update 携带全量快照（partial + message），平方放大事故源头，先瘦身再分发
		if (event.type === "message_update") event = slimMessageUpdate(event);
		// toolResult 大结果四份快照重复携带（0.5.2 白屏事故降压层）：image base64 剥除 + 超长 text 截断
		event = slimBulkyEvent(event);
		// 流式熔断：病态输出（空白洪流/超量）trip 后 abort 会话，并丢弃后续增量（trace 与转发同步止血）
		const verdict = this.streamGuard.inspect(sessionId, event);
		if (verdict !== "pass") {
			if (verdict !== "suppress") {
				log.error("stream guard tripped, aborting session", sessionId, { verdict });
				void (opts?.abort ? opts.abort() : this.abort(sessionId)).catch(() => {});
				// 熔断显形：合成 stream_guard_tripped UI 事件（subagent_mutex 同款：union + IPC 转发 +
				// 不进 trace），reducer 产 warning 条——否则「回复戛然而止」零 UI 信号。
				// 合成事件直接 emit，不喂回 streamGuard.inspect（防线不能自触发）。
				if (opts?.forward !== false) {
					this.eventEmitter.emit({ sessionId, event: { type: "stream_guard_tripped", verdict } });
				}
			}
			return;
		}
		if (
			opts?.recordTrace !== false &&
			event.type !== "subagent_mutex" &&
			event.type !== "stream_guard_tripped" &&
			event.type !== "subagent_background_update" &&
			event.type !== "message_control_update"
		)
			this.traces.record(sessionId, event as AgentSessionEvent);
		if (opts?.forward !== false) {
			this.eventEmitter.emit({ sessionId, event: event as SessionEvent });
		}
	}

	private async prewarmAntigravityProvider(): Promise<void> {
		if (!this.antigravityPrewarmPromise) {
			this.antigravityPrewarmPromise = prewarmAntigravityProvider({
				getRuntime: () => this.getModelRuntime(),
			}).catch((error) => {
				log.warn("Antigravity startup prewarm failed; normal session loading remains available", error);
				this.antigravityPrewarmPromise = undefined;
			});
		}
		await this.antigravityPrewarmPromise;
	}

	async init(): Promise<void> {
		await this.getModelRuntime();
		await this.prewarmAntigravityProvider();
	}

	/** 项目文件列表（@ 补全数据源，相对路径、目录带尾 /，TTL 缓存） */
	async listProjectFiles(cwd?: string): Promise<string[]> {
		return walkProjectFiles(cwd || this.options.defaultCwd || process.cwd());
	}

	async createSession(options: CreateSessionOptions): Promise<SessionMeta> {
		const runtime = await this.getModelRuntime();
		const cwd = options.cwd || this.options.defaultCwd || process.cwd();
		const model =
			options.provider && options.modelId ? runtime.getModel(options.provider, options.modelId) : undefined;
		const session = await this.wireSession(cwd, undefined, async (deps) => {
			const { settingsManager, resourceLoader } = await deps.load();
			return createAgentSession({
				cwd,
				modelRuntime: runtime,
				model,
				thinkingLevel: options.thinkingLevel as ThinkingLevel | undefined,
				tools: this.options.tools,
				customTools: this.buildCustomTools(deps.gate, deps.preferBuiltin, deps.modeRef, deps.getSessionId),
				sessionManager: SessionManager.create(cwd),
				settingsManager,
				resourceLoader,
				...codemodeSessionOptions(settingsManager, getAgentDir()),
			});
		});
		log.info("session created", session.sessionId, { cwd });
		return this.toMetaOrThrow(session.sessionId);
	}

	/**
	 * 打开会话（幂等 + single-flight，spec D4）：
	 * - key = 规范化绝对路径 → 同一文件并发 open 共享一次构造；
	 * - 已在 registry 的 sessionId 直接返回现有 entry 的最新 meta，**不构造第二实例**
	 *   （短路在资源加载/扩展构造之前，重复 open 不再重复 subscribe/trace）；
	 * - 失败（含构造失败）必清 in-flight key → 可重试。
	 */
	async openSession(filePath: string): Promise<SessionMeta> {
		const key = resolve(filePath);
		return this.openFlights.run(key, () => this.openSessionOnce(key));
	}

	/**
	 * 已加载实例按**规范化 sessionFile 精确匹配**（词法键，不做 IO、不猜身份）：
	 * 只用于「这条路径就是当前 registry 实例的文件」这种确定性事实，
	 * 不按 sessionId/文件名反推（外部同名文件不得借 UUID 命中内存会话）。
	 */
	private registeredSessionByFile(filePath: string): RegisteredSession | undefined {
		const key = backendSessionPathKey(filePath);
		for (const entry of this.registry.list()) {
			const file = entry.session.sessionFile;
			if (file && backendSessionPathKey(file) === key) return entry;
		}
		return undefined;
	}

	/**
	 * registry 文件命中后的路径可信判定（命中只说明「这条词法路径是当前实例的计划文件」）：
	 * - 文件（含悬空链接）存在：必须继续 ordinary/subagent 的真实路径校验（realpath + 根包含）；
	 * - 文件确实不存在：只允许真正未落盘、普通可写、且父目录真实路径仍在普通会话根内的实例重接；
	 * - 子代理产物/只读会话/已落盘后被删一律不接回。
	 */
	private async isTrustedLiveSessionPath(filePath: string, entry: RegisteredSession): Promise<boolean> {
		if (isSubagentSessionPath(filePath)) {
			// 子代理产物先有文件；缺失/逃逸都不得接回（不升权、不写入）
			return (await validateSubagentSessionFile(filePath)) !== undefined;
		}
		if (!isOrdinarySessionPath(filePath)) return false;
		let pathEntryExists = false;
		try {
			lstatSync(filePath);
			pathEntryExists = true;
		} catch {
			pathEntryExists = false;
		}
		// 文件/悬空链接存在：按真实路径校验（根外 symlink 不得借注册匹配放行）
		if (pathEntryExists) return (await validateOrdinarySessionFile(filePath)) !== undefined;
		if (entry.readOnly) return false;
		if (!isUnflushedNewSession(entry.session.sessionManager)) return false;
		return (await validateUnpersistedOrdinarySessionPlan(filePath)) !== undefined;
	}

	private async openSessionOnce(filePath: string): Promise<SessionMeta> {
		// 未落盘会话（首条 user 消息之前只有计划路径）在 renderer reload 后必须还能接回同一实例。
		// 但「注册匹配」不等于磁盘路径可信：命中后先做 isTrustedLiveSessionPath 判定，
		// 不可信时落回下面的既有校验统一拒绝（受控根内 symlink 逃逸/已删文件不会被短接放行）。
		const reattached = this.registeredSessionByFile(filePath);
		if (reattached) {
			if (await this.isTrustedLiveSessionPath(filePath, reattached)) {
				log.info("session open reattached to live instance", reattached.session.sessionId, {
					file: filePath,
				});
				return this.catalogMeta(this.registry.toMeta(reattached));
			}
			// 受控根外的路径不属于本机制承诺面：文件已不存在时不能凭 registry 复活（只有存在文件才落回既有 open）
			if (!isSubagentSessionPath(filePath) && !isOrdinarySessionPath(filePath) && !existsSync(filePath)) {
				throw new Error("Invalid stored session path");
			}
		}
		// 读 header 拿到 sessionId（只读文件头，不构造会话）后先查 registry：
		// 子代理产物目录下的会话文件 = 只读检视（spec §8.1：防能力静默漂移/递归绕过）。
		// 其运行 trace 由 runner 管理，检视页不可写，故不另建 recorder（避免覆盖运行中的 recorder）。
		const isSubagent = isSubagentSessionPath(filePath);
		const liveHandle = isSubagent ? this.findRunningSubagentByFile(filePath) : undefined;
		const validSubagentOnDisk = isSubagent ? await validateSubagentSessionFile(filePath) : false;
		if (isSubagent && !validSubagentOnDisk && !liveHandle) {
			throw new Error("Invalid subagent transcript path");
		}
		if (isOrdinarySessionPath(filePath) && !(await validateOrdinarySessionFile(filePath))) {
			throw new Error("Invalid stored session path");
		}
		const sessionManager =
			isSubagent && !validSubagentOnDisk && liveHandle
				? SessionManager.inMemory(liveHandle.cwd, { id: liveHandle.sessionId })
				: SessionManager.open(filePath);
		const existing = this.registry.get(sessionManager.getSessionId());
		if (existing) {
			log.info("session open short-circuited", sessionManager.getSessionId(), { file: filePath });
			return this.catalogMeta(this.registry.toMeta(existing));
		}
		const runtime = await this.getModelRuntime();
		const cwd = sessionManager.getCwd() || liveHandle?.cwd || process.cwd();
		const readOnly = isSubagent;
		const session = await this.wireSession(
			cwd,
			readOnly,
			async (deps) => {
				const { settingsManager, resourceLoader } = await deps.load();
				return createAgentSession({
					sessionManager,
					modelRuntime: runtime,
					// 与 create 对称应用工具白名单（F1 修复；SDK 仅在初始激活工具集层面消费，
					// 会话文件不持久化工具开关，重开无状态冲突）
					tools: this.options.tools,
					settingsManager,
					resourceLoader,
					...codemodeSessionOptions(settingsManager, getAgentDir()),
					customTools: this.buildCustomTools(
						deps.gate,
						deps.preferBuiltin,
						deps.modeRef,
						readOnly ? undefined : deps.getSessionId,
					),
				});
			},
			isSubagent ? filePath : undefined,
		);
		log.info("session opened", session.sessionId, { file: filePath });
		return this.toMetaOrThrow(session.sessionId);
	}

	/**
	 * create/open 共有接线：权限三件套（gate/confirmBridge/modeRef）→ 资源加载 → 会话构造
	 * （差异项由 makeSession 提供：create 传 model/tools/thinkingLevel 与新 manager；open 传
	 * 既有 manager + tools，model/thinkingLevel 有意不传——SDK 缺省时从会话文件恢复，
	 * 传了反而覆盖用户原选择，见 sdk.js 恢复分支）→
	 * subagent mutex 通知 → 扩展绑定 → 订阅/注册（gate/dialogs/modeRef 随 entry 单记录）→ trace。
	 */
	private async wireSession(
		cwd: string,
		readOnly: boolean | undefined,
		makeSession: (deps: {
			gate: PermissionGate;
			preferBuiltin: boolean;
			modeRef: PermissionModeRef;
			getSessionId: () => string | undefined;
			/** 两阶段资源加载（信任决策走 projectLoader 既有链路）；懒执行：makeSession 决定时机 */
			load: () => Promise<{ settingsManager: SettingsManagerType; resourceLoader: DefaultResourceLoader }>;
		}) => Promise<CreateAgentSessionResult>,
		subagentFile?: string,
	): Promise<AgentSession> {
		const gate = new PermissionGate((req) => this.permissionEmitter.emit(req));
		gate.setResolvedListener((result) => this.permissionResolvedEmitter.emit(result));
		// 权限扩展的确认通道直接桥到 gate（携带 kind/suggestDir 元数据，驱动「允许此目录」/持久化）
		const confirmBridge: PermissionConfirm = (title, message, meta) =>
			gate.confirm(title, message, meta, gateRunSignal?.());
		// 会话权限模式引用：一律 default 起步（D1：不落盘、不继承），随工厂闭包注入求值链
		let gateRunSignal: (() => AbortSignal | undefined) | undefined;
		let boundSessionId: string | undefined;
		const modeRef: PermissionModeRef = { current: "default" };
		const mcpOwner = readOnly ? undefined : this.mcpRuntime.owner(cwd);
		if (mcpOwner) this.mcpOwners.set(modeRef, mcpOwner);
		let loaded: { settingsManager: SettingsManagerType; resourceLoader: DefaultResourceLoader } | undefined;
		const load = async () => {
			loaded ??= await this.projectLoader.load(cwd, {
				confirm: confirmBridge,
				modeRef,
				mcpObserver: mcpOwner?.observer,
			});
			return loaded;
		};
		const preferBuiltin = await this.subagentPreferBuiltin();
		let session: AgentSession;
		let extensionsResult: CreateAgentSessionResult["extensionsResult"];
		let modelFallbackMessage: string | undefined;
		try {
			({ session, extensionsResult, modelFallbackMessage } = await makeSession({
				gate,
				preferBuiltin,
				modeRef,
				getSessionId: () => boundSessionId,
				load,
			}));
		} catch (error) {
			mcpOwner?.close();
			this.mcpOwners.delete(modeRef);
			throw error;
		}
		boundSessionId = session.sessionId;
		gate.bindSession(session.sessionId);
		if (!readOnly) session.setCompactionPolicy(createCompactionRequestPolicy(getAgentDir()));
		const messageControl = readOnly ? undefined : this.enableMessageControl(session);
		const messageControlAdapter = messageControl ? createMessageControlAdapter(messageControl) : undefined;
		gateRunSignal = () => messageControlAdapter?.signal;
		const unsubscribeMessageControl = messageControl?.subscribe((update) =>
			this.eventEmitter.emit({
				sessionId: session.sessionId,
				event: {
					type: "message_control_update",
					...update,
					snapshot: projectControlSnapshot(update.snapshot),
				},
			}),
		);
		const mutex = applySubagentMutex(session, extensionsResult, preferBuiltin);
		if (mutex.shadowed.length > 0) {
			log.info("third-party subagent tools shadowed", session.sessionId, mutex);
			for (const shadowed of mutex.shadowed) {
				this.emitEvent(session.sessionId, {
					type: "subagent_mutex",
					extensionPath: shadowed.extensionPath,
					tools: shadowed.tools,
				});
			}
		}
		let dialogs: ExtensionDialogHost;
		try {
			dialogs = await this.bindSessionExtensions(session, session.sessionId, () => messageControl?.signal);
		} catch (error) {
			mcpOwner?.close();
			this.mcpOwners.delete(modeRef);
			throw error;
		}
		const unsubscribe = session.subscribe((event) => {
			autoNameSession(session, event);
			this.emitEvent(session.sessionId, event);
		});
		try {
			this.registry.add({
				session,
				modelFallbackMessage,
				unsubscribe,
				cwd,
				gate,
				dialogs,
				messageControl,
				messageControlAdapter,
				unsubscribeMessageControl,
				modeRef,
				readOnly: readOnly || undefined,
				...(subagentFile ? { subagentFile } : {}),
			});
			mcpOwner?.bind(session.sessionId);
			// 旧会话重开：转录记录的工具集优先于 defaultTools，codemode 又以 defaultActive:false 注册，
			// 不补这一下，默认开启与独占模式在历史会话里都形同关闭。
			if (!readOnly) ensureCodemodeActive(session, getAgentDir());
			// 这一代开始了：领取新代次（早报过的会话也在这里拿到最终代次；dispose 后重开会是新的一代）
			this.channelSubs.noteSessionOpened(session.sessionId);
		} catch (error) {
			mcpOwner?.close();
			this.mcpOwners.delete(modeRef);
			try {
				this.channelWatchCleanups.get(modeRef)?.();
			} catch (cleanupError) {
				log.warn("conflicting watcher cleanup failed", session.sessionId, cleanupError);
			} finally {
				this.channelWatchCleanups.delete(modeRef);
			}
			// Release only the new instance: no holder-id cleanup or shutdown emission.
			try {
				releaseEntryResources({
					unsubscribe,
					gate,
					dialogs,
					messageControl,
					messageControlAdapter,
					unsubscribeMessageControl,
				});
			} catch (cleanupError) {
				log.warn("conflicting entry cleanup failed", session.sessionId, cleanupError);
			}
			try {
				session.dispose();
			} catch (cleanupError) {
				log.warn("conflicting SDK dispose failed", session.sessionId, cleanupError);
			}
			log.error("session register conflicted; constructed instance disposed", {
				sessionId: session.sessionId,
			});
			throw error;
		}
		if (!readOnly) await this.traces.start(session.sessionId, session.sessionManager.getSessionDir());
		return session;
	}

	async listSessions(cwd?: string): Promise<SessionMeta[]> {
		const target = cwd || this.options.defaultCwd || process.cwd();
		const activeIds = this.activeSessionIds();
		return (await SessionManager.list(target))
			.filter((info) => !activeIds.has(info.id))
			.map((info) => sessionInfoToMeta(info, { cwdFallback: target, active: false }));
	}

	/** 跨全部项目目录枚举会话（项目管理页用）：磁盘历史 ∪ 本进程经手过的会话（含未落盘的 empty/held） */
	async listAllSessions(): Promise<SessionMeta[]> {
		const activeIds = this.activeSessionIds();
		const disk = (await SessionManager.listAll())
			.filter((info) => info.cwd)
			.map((info) =>
				sessionInfoToMeta(info, {
					cwdFallback: "",
					active: activeIds.has(info.id),
					// subagent 产物会话只读（LAN 列表/写端点禁用判定用）
					readOnly: isSubagentSessionPath(info.path) || undefined,
				}),
			);
		// live meta 原样带 readOnly（不升权）：合并只负责去重，不重算权限
		const live = this.registry
			.list()
			.map((entry) => this.catalogMeta(this.registry.toMeta(entry)))
			.filter((meta) => meta.sessionFile);
		// 归档是视图状态：统一在这里贴一次，避免各调用方各拼一套
		const archived = await this.archiveStore.ids();
		return mergeLiveSessionMetas(disk, live).map((meta) =>
			archived.has(meta.sessionId) ? { ...meta, archived: true } : meta,
		);
	}

	/** 归档 / 取消归档（视图状态；不改会话内容，也不阻止打开） */
	async setSessionArchived(sessionId: string, archived: boolean): Promise<void> {
		if (archived) await this.archiveStore.archive(sessionId);
		else await this.archiveStore.unarchive(sessionId);
	}

	private activeSessionIds(): Set<string> {
		return new Set(this.registry.list().map((e) => e.session.sessionId));
	}

	/**
	 * channel-watch 扩展回调入口（spec §6.1）：上报该会话当前的「有效运行态订阅」快照。
	 * 只存 topic 名（不存消息内容）；空集 = 移出快照（退订最后一个 topic 即恢复普通 GC 资格）。
	 * 这里只存取快照，不做保护策略（策略在 closeSession 的 intent 守卫与 renderer 纯策略层）。
	 */
	reportChannelSubscriptions(sessionId: string, topics: ReadonlySet<string>): void {
		this.channelSubs.report(sessionId, topics);
	}

	/** 单会话订阅快照（renderer 一次性查询 / reload 恢复用）：带 (generation, revision) 供 renderer 判新旧 */
	getChannelSubscriptions(sessionId: string): ChannelSubscriptionsSnapshot {
		return this.channelSubs.snapshot(sessionId);
	}

	/**
	 * 订阅快照变化事件（spec D1）：载荷是完整快照。renderer 先建立订阅再取快照，两条路径互相乱序时
	 * 用 (generation, revision) 判新旧（见 `stores/channel-subscriptions.ts`）。
	 */
	onChannelSubscriptionsChanged(handler: (snapshot: ChannelSubscriptionsSnapshot) => void): () => void {
		return this.channelSubs.subscribe(handler);
	}

	/**
	 * renderer GC 查询用（spec §6.2）：**仍在 registry 中**且有效频道订阅非空的会话 ID
	 * （顺序不构成契约）。按 registry 过滤是兜底：回调/构造异常路径可能留下孤儿键，
	 * 不能让一个已不存在的会话 ID 永久影响 GC 判定。
	 */
	getChannelSubscriptionSessionIds(): string[] {
		return this.channelSubs.loadedSessionIdsWithSubscriptions();
	}

	/**
	 * 关会话（默认**用户主动关**）：agent 还在跑（含等审批）时拒绝——run 中途把后端会话 dispose 会直接掐断本轮，
	 * 内存策略（自动卸载）靠这道兵底兼固（策略层已保护，这里是最后一道门）。
	 * 自动卸载走同一个方法：行为与主动关基本一致，只是调用点分开（renderer 侧 `unloadSession`，intent="gc"），
	 * 且 intent="gc" 时多一道频道订阅守卫（订阅场景下卸了就收不到唤醒——这是显式订阅语义，见 spec §6.2），
	 * 并在任何 await 之前同步持有 SDK 空闲租约（关闭期间不得再被提交，见 `tryAcquireIdleLease` 分支）。
	 */
	async closeSession(
		sessionId: string,
		intent: SessionCloseIntent = "user",
		opts?: { stopBackgroundSubagents?: boolean },
	): Promise<SessionCloseResult> {
		const entry = this.registry.get(sessionId);
		// 没有该会话 = 它本来就没在跑（幂等成功）：调用方该照常清掉自己的会话条目
		if (!entry) return { closed: true };
		if (this.sessionHasUnsettledControl(entry)) {
			log.warn("closeSession ignored: active or pending message control", sessionId);
			return { closed: false };
		}
		if (this.backgroundSubagents.hasRunning(sessionId)) {
			// 用户确认「停止后台任务并关闭」才停；GC 卸载永不替用户停掉后台批次
			if (intent === "gc" || opts?.stopBackgroundSubagents !== true) {
				log.warn("closeSession ignored: running background subagents", sessionId);
				return { closed: false, reason: "background_subagents" };
			}
			// 父会话随即关闭，完成通知无处可投（abortForParent 不投递）
			await this.backgroundSubagents.abortForParent(sessionId);
		}
		// 自动 GC 不得卸掉有频道订阅的会话（快照按 sessionId 精确查，退订后自然恢复资格）。
		// 显式关（intent="user"/缺省，含 delete 路径）不受此限：用户意图优先，订阅也不能绑架用户。
		if (intent === "gc" && this.channelSubs.snapshot(sessionId).topics.length > 0) {
			log.info("closeSession ignored: channel subscriptions", sessionId);
			return { closed: false };
		}
		if (intent === "gc") {
			// 预检和处置合并不能锁住 SDK：shutdown 的 await 期间仍可能接收新输入。
			// 同步领取空闲租约并持有到处置结束；预热或其他在途操作持有执行权时延后 GC。
			const lease = entry.session.tryAcquireIdleLease();
			if (!lease) {
				log.info("closeSession ignored: session is not idle", sessionId);
				return { closed: false };
			}
			try {
				await this.disposeSession(entry);
			} finally {
				lease.release();
			}
			return { closed: true };
		}
		// 显式关（user/缺省，含 delete 路径）不取租约：用户意图优先，行为保持。
		await this.disposeSession(entry);
		return { closed: true };
	}

	/** Registered-session-only auxiliary groups; conflict cleanup must not touch holder ids. */
	private beforeSessionShutdown(entry: RegisteredSession): void {
		const failures: unknown[] = [];
		try {
			this.channelWatchCleanups.get(entry.modeRef)?.();
		} catch (error) {
			failures.push(error);
		} finally {
			this.channelWatchCleanups.delete(entry.modeRef);
		}
		try {
			this.mcpOwners.get(entry.modeRef)?.close();
		} catch (error) {
			failures.push(error);
		} finally {
			this.mcpOwners.delete(entry.modeRef);
		}
		if (failures.length) throw failures[0];
	}

	private afterSessionDispose(entry: RegisteredSession): void {
		const id = entry.session.sessionId;
		const failures: unknown[] = [];
		try {
			this.channelSubs.dispose(id);
		} catch (error) {
			failures.push(error);
		}
		try {
			this.streamGuard.cleanup(id);
		} catch (error) {
			failures.push(error);
		}
		try {
			this.eventRates.delete(id);
		} catch (error) {
			failures.push(error);
		}
		if (failures.length) throw failures[0];
	}

	private sessionHasUnsettledControl(entry: RegisteredSession): boolean {
		if (entry.session.isStreaming) return true;
		const snapshot = entry.messageControl?.getSnapshot();
		if (!snapshot) return false;
		if (["preparing", "running", "compacting", "interrupting", "blocked"].includes(snapshot.phase))
			return true;
		return this.sessionHasPendingUserMessages(entry) || snapshot.operation?.sendAfterStop === true;
	}

	private sessionHasPendingUserMessages(entry: RegisteredSession): boolean {
		const snapshot = entry.messageControl?.getSnapshot();
		return (
			!!snapshot &&
			(snapshot.items.some((item) => item.source === "user") || snapshot.operation?.sendAfterStop === true)
		);
	}

	/** 真正的处置：dispose + registry/全局键控子系统清理（closeSession 与 deleteSession 共用） */
	private disposeSession(entry: RegisteredSession): Promise<void> {
		const pending = this.sessionDisposals.get(entry);
		if (pending) return pending;
		// Publish the identity-keyed Promise before running cleanup, including reentrant callers.
		const disposal = Promise.resolve().then(() => this.disposeRegisteredSession(entry));
		this.sessionDisposals.set(entry, disposal);
		return disposal;
	}

	private async disposeRegisteredSession(entry: RegisteredSession): Promise<void> {
		const sessionId = entry.session.sessionId;
		if (this.registry.get(sessionId) !== entry) return;
		const failures: unknown[] = [];
		try {
			this.beforeSessionShutdown(entry);
		} catch (error) {
			failures.push(error);
		}
		// 先把 session_shutdown 送给扩展，再 dispose（详见 emitSessionShutdown 注释）：
		// SDK 的 dispose() 不发这个事件，而官方 mcp 扩展只在它里面关 MCP stdio 子进程 ——
		// 顺序反了就漏子进程，也会让扩展拿到的 ctx 已失效。
		// 派发失败只记日志、不阻断处置（否则下面的 registry/gate/traces 清理全会漏掉）。
		await emitSessionShutdown(entry.session).catch((error: unknown) => {
			log.warn("session_shutdown 派发失败，继续处置会话", {
				sessionId,
				error: error instanceof Error ? error.message : String(error),
			});
		});
		// Synchronous quit may have disposed this entry (or a new incarnation now owns the id).
		if (this.registry.get(sessionId) !== entry) {
			if (failures.length) throw failures[0];
			return;
		}
		try {
			entry.session.dispose();
		} catch (error) {
			failures.push(error);
		}
		// Normal close keeps history cancellation after SDK dispose and before entry release.
		try {
			this.historyGate.cancel(sessionId);
		} catch (error) {
			failures.push(error);
		}
		// entry 级清理：unsubscribe + gate/dialogs dispose（pending 对话框按 sessionClosed 结算，
		// 广播 resolved 让 renderer 撤卡；扩展 Promise 落取消值）
		try {
			this.registry.delete(sessionId);
		} catch (error) {
			failures.push(error);
		} finally {
			this.historyPagers.delete(sessionId);
		}
		try {
			this.afterSessionDispose(entry);
		} catch (error) {
			failures.push(error);
		}
		try {
			await this.traces.stop(sessionId);
		} catch (error) {
			failures.push(error);
		}
		if (failures.length) throw failures[0];
		log.info("session closed", sessionId);
	}

	/** 删除历史会话（pi 无删除 API，会话即磁盘 jsonl，直接删文件） */
	async deleteSession(sessionId: string, sessionFile?: string): Promise<void> {
		const entry = this.registry.get(sessionId);
		const sessionDir = entry?.session.sessionManager.getSessionDir();
		const file = sessionFile ?? entry?.session.sessionManager.getSessionFile();
		if (entry && this.sessionHasPendingUserMessages(entry)) {
			throw new Error(
				"SESSION_MESSAGE_CONTROL_PENDING: discard pending messages before deleting this session",
			);
		}
		// 显式删除是用户的明确意图（既有行为：即便正跑着也删），**绕开 closeSession 的 isStreaming 拒绝**，
		// 否则会变成「拒绝 dispose 但磁盘文件照删」的跛脚状态（阶段 0 实测确认这条路径不先 abort）
		await this.backgroundSubagents.abortForParent(sessionId);
		if (entry) await this.disposeSession(entry);
		if (!file) throw new Error(`Session file not found: ${sessionId}`);
		// 文件可能还不存在：0 消息会话（首条 prompt 没过 preflight）只有**计划路径**，SDK 要等
		// 追加第一条 entry 才落盘。这类会话在左栏有行（目录也记着它，见 renderer stores/projects.ts
		// 的写穿），删掉它应当照常成功——幂等：本来就没有文件 = 已经是「不存在」状态。
		await unlink(file).catch((error: NodeJS.ErrnoException) => {
			if (error.code !== "ENOENT") throw error;
		});
		if (sessionDir) await TraceRecorder.removeAll(sessionDir, sessionId);
		this.channelSubs.delete(sessionId);
		log.info("session deleted", sessionId);
	}

	/**
	 * 移动会话到其他项目：文件搬家 + 头部 cwd 改写（spec PLAN-session-move-project §三）。
	 * sessionId 不变（置顶/权限模式/工作区等按 id 记的状态无损保留）；移动后重开会在新项目
	 * 目录下加载资源。流式/压缩中拒绝（可逆操作不学 deleteSession 强拆正在跑的一轮）；
	 * 活跃空闲会话先 dispose 再搬，搬完按新路径重开（返回新 meta，标签页无感归位）。
	 */
	async moveSession(sessionId: string, targetCwd: string, sessionFile?: string): Promise<SessionMeta> {
		const entry = this.registry.get(sessionId);
		const file = sessionFile ?? entry?.session.sessionManager.getSessionFile();
		if (entry && (entry.session.isStreaming || entry.session.isCompacting)) {
			throw new Error("Cannot move while the agent is running or context is compacting");
		}
		if (entry) await this.disposeSession(entry);
		if (!file) throw new Error(`Session file not found: ${sessionId}`);
		const newPath = await moveSessionFile(file, targetCwd);
		log.info("session moved", sessionId, { from: file, to: newPath });
		// 活跃会话：重开（资源加载/信任/权限全部落在新 cwd）并返回新 meta
		if (entry) return this.openSession(newPath);
		// 历史会话：离线枚举拿 name/messageCount 等构造 meta（与 listSessions 同源）
		const target = resolve(targetCwd);
		const info = (await SessionManager.list(target)).find((item) => item.id === sessionId);
		if (!info) throw new Error(`Moved session could not be enumerated: ${sessionId}`);
		return sessionInfoToMeta(info, { cwdFallback: target, active: false });
	}

	/**
	 * 会话 → 可读 Markdown 转录临时文件（拖入输入栏胶囊用，spec PLAN §〇）。
	 * 活跃会话走 registry，未打开的纯解析文件（同 peek，零副作用）；
	 * 同一 sessionId 重复导出覆盖同名临时文件。
	 *
	 * `nameHint`：renderer 拖拽载荷里的会话显示名（与左栏一致）。未打开会话在磁盘上可能没有
	 * `session_info`，只靠文件解析会退化成 sessionId → 胶囊显示 UUID。故优先用调用方给的语义名，
	 * 其次活跃会话名，再次会话文件里最后一条 `session_info`，最后才回退 sessionId。
	 */
	async exportSessionTranscript(
		sessionId: string,
		sessionFile?: string,
		cwd?: string,
		nameHint?: string,
	): Promise<{ path: string }> {
		let messages: SessionMessage[];
		let sessionName = typeof nameHint === "string" ? nameHint.trim() : "";
		const entry = this.registry.get(sessionId);
		if (entry) {
			messages = await this.getSessionMessages(sessionId);
			sessionName ||= entry.session.sessionManager.getSessionName()?.trim() ?? "";
		} else {
			const file = sessionFile ?? (await this.findUnloadedSessionFile(sessionId, cwd));
			if (!file) throw new Error(`Session not found: ${sessionId}`);
			const content = await readFile(file, "utf8");
			messages = readSessionMessagesFromContent(content, this.branchMessageOptions);
			sessionName ||= readSessionNameFromContent(content) ?? "";
		}
		const dir = join(tmpdir(), "percho-transcripts");
		await mkdir(dir, { recursive: true });
		const path = join(dir, transcriptFileName(sessionId, sessionName));
		await writeFile(path, buildSessionTranscript(messages), "utf8");
		return { path };
	}

	private enableMessageControl(session: AgentSession): MessageControlHandle | undefined {
		const candidate = session as AgentSession & { enableMessageControl?: () => MessageControlHandle };
		return typeof candidate.enableMessageControl === "function"
			? candidate.enableMessageControl()
			: undefined;
	}

	getMessageControlSnapshots(): ControlSnapshot[] {
		return this.registry.list().flatMap((entry) => {
			const result = entry.messageControl?.getSnapshot();
			return result ? [projectControlSnapshot(result)] : [];
		});
	}

	async getMessageControl(sessionId: string): Promise<ControlResult<ControlSnapshot>> {
		const entry = this.registry.get(sessionId);
		if (!entry) return failure("not_found", "Session is not active");
		if (!entry.messageControl)
			return failure(entry.readOnly ? "read_only" : "not_found", "Message control is unavailable");
		const result = entry.messageControlAdapter?.getSnapshot() ?? {
			ok: true,
			value: entry.messageControl.getSnapshot(),
		};
		return result.ok
			? { ok: true, value: projectControlSnapshot(result.value) }
			: projectControlError(result);
	}

	async submitMessage(request: MessageSubmitRequest): Promise<ControlResult<MessageAck>> {
		if (
			!request ||
			typeof request.sessionId !== "string" ||
			!request.sessionId ||
			typeof request.runtimeId !== "string" ||
			!request.runtimeId ||
			typeof request.requestId !== "string" ||
			!request.requestId ||
			!(["queue", "steer", "interrupt"] as const).includes(request.mode)
		)
			return failure("invalid_payload", "Message control request identity or mode is invalid");
		const entry = this.registry.get(request.sessionId);
		if (!entry) return failure("not_found", "Session is not active");
		if (entry.readOnly) return failure("read_only", "Session is read-only");
		if (!entry.messageControl) return failure("not_found", "Message control is unavailable");
		const valid = validateControlledPayload(request.payload);
		if (!valid.ok) return valid;
		const snapshotResult = entry.messageControlAdapter?.getSnapshot();
		if (!snapshotResult?.ok) return failure("not_found", "Message control snapshot unavailable");
		const snapshot = projectControlSnapshot(snapshotResult.value);
		if (request.runtimeId !== snapshot.runtimeId)
			return failure("stale_runtime", "Session runtime changed", snapshot);
		if (snapshot.phase === "compacting" && snapshot.compactionKind === "manual")
			return failure("compacting", "Cannot send while manually compacting", snapshot);
		if (request.payload.images?.length && entry.session.model && !entry.session.model.input.includes("image"))
			return failure("image_unsupported", "The active model does not support image input", snapshot);
		const commandCandidates = [
			request.payload.draft?.slashCommand,
			request.payload.draft?.text,
			request.payload.text,
		];
		if (
			request.mode !== "queue" &&
			(Boolean(request.payload.draft?.slashCommand) ||
				commandCandidates.some((value) => typeof value === "string" && value.trimStart().startsWith("/")))
		)
			return failure(
				"command_mode_unsupported",
				"Stop the current run before sending a slash command",
				snapshot,
			);
		const structuredDocument = request.payload.document ?? request.payload.draft?.document;
		if (structuredDocument) {
			const bridge = composerInputBridge(entry.session.resourceLoader);
			if (!bridge) return failure("invalid_payload", "Composer input adapter is unavailable", snapshot);
			return bridge.submit(request, async () => {
				let submission: Awaited<ReturnType<typeof bridge.prepareSubmission>>;
				try {
					submission = await bridge.prepareSubmission(entry.session.resourceLoader, structuredDocument, {
						slashCommand: request.payload.draft?.slashCommand,
						promptTemplates: entry.session.promptTemplates,
						isExtensionCommand: (name) => Boolean(entry.session.extensionRunner?.getCommand(name)),
					});
				} catch (err) {
					return failure("invalid_payload", err instanceof Error ? err.message : String(err), snapshot);
				}
				const prepared = submission.prepared;
				const preservedDraft = request.payload.draft
					? {
							...request.payload.draft,
							...(request.payload.draft.document
								? { document: parseComposerDocument(request.payload.draft.document) }
								: {}),
						}
					: {
							text: submission.cleanText,
							document: prepared.document,
							attachments: [],
							quotes: [],
							slashCommand: null,
						};
				const forwardedRequest: MessageSubmitRequest = {
					...request,
					payload: {
						...request.payload,
						text: submission.text,
						document: prepared.document,
						draft: preservedDraft,
					},
				};
				const result =
					(await entry.messageControlAdapter?.submit(forwardedRequest, {
						expandPromptTemplates: submission.expandPromptTemplates,
					})) ?? failure("not_found", "Message control is unavailable");
				return projectControlResult(result);
			});
		}
		const result =
			(await entry.messageControlAdapter?.submit(request)) ??
			failure("not_found", "Message control is unavailable");
		return projectControlResult(result);
	}

	async changePendingMessage(
		request: ChangePendingMessageRequest,
	): Promise<ControlResult<ChangePendingMessageResult>> {
		if (
			!request ||
			typeof request.sessionId !== "string" ||
			typeof request.runtimeId !== "string" ||
			typeof request.requestId !== "string" ||
			typeof request.messageId !== "string" ||
			!Number.isInteger(request.expectedRevision) ||
			!["steer", "interrupt", "resend", "discard"].includes(request.action)
		)
			return failure("invalid_payload", "Pending message request is invalid");
		const entry = this.registry.get(request.sessionId);
		if (!entry) return failure("not_found", "Session is not active");
		if (entry.readOnly) return failure("read_only", "Session is read-only");
		if (!entry.messageControl) return failure("not_found", "Message control is unavailable");
		const current = projectControlSnapshot(entry.messageControl.getSnapshot());
		if (
			request.sessionId !== entry.session.sessionId ||
			request.runtimeId !== current.runtimeId ||
			!request.requestId ||
			!request.messageId ||
			!Number.isInteger(request.expectedRevision)
		)
			return failure("stale_runtime", "Message control identity is invalid", current);
		const result =
			(await entry.messageControlAdapter?.changePending(request)) ??
			failure("not_found", "Message control is unavailable");
		return projectControlResult(result);
	}

	async recoverPendingMessage(
		request: PendingMessageRequest,
	): Promise<ControlResult<RecoverPendingMessageResult>> {
		if (
			!request ||
			typeof request.sessionId !== "string" ||
			typeof request.runtimeId !== "string" ||
			typeof request.requestId !== "string" ||
			typeof request.messageId !== "string" ||
			!Number.isInteger(request.expectedRevision)
		)
			return failure("invalid_payload", "Pending message request is invalid");
		const entry = this.registry.get(request.sessionId);
		if (!entry) return failure("not_found", "Session is not active");
		if (entry.readOnly) return failure("read_only", "Session is read-only");
		if (!entry.messageControl) return failure("not_found", "Message control is unavailable");
		const current = projectControlSnapshot(entry.messageControl.getSnapshot());
		if (
			request.sessionId !== entry.session.sessionId ||
			request.runtimeId !== current.runtimeId ||
			!request.requestId ||
			!request.messageId ||
			!Number.isInteger(request.expectedRevision)
		)
			return failure("stale_runtime", "Message control identity is invalid", current);
		const result =
			entry.messageControlAdapter?.recover(request) ?? failure("not_found", "Message control is unavailable");
		if (!result.ok) return projectControlError(result);
		const decoded = decodeComposerTransport(result.value.payload.text);
		const document =
			decoded?.document ?? result.value.payload.document ?? result.value.payload.draft?.document;
		const cleanText = document ? composerDocumentText(document) : result.value.payload.text;
		const existingDraft = result.value.payload.draft;
		const draftDocument = existingDraft?.document ? parseComposerDocument(existingDraft.document) : undefined;
		return {
			ok: true,
			value: {
				...result.value,
				snapshot: projectControlSnapshot(result.value.snapshot),
				payload: {
					...result.value.payload,
					text: cleanText,
					...(document ? { document } : {}),
					...(existingDraft
						? {
								draft: {
									...existingDraft,
									text: draftDocument ? composerDocumentText(draftDocument) : existingDraft.text,
									...(draftDocument ? { document: draftDocument } : {}),
								},
							}
						: {}),
				},
			},
		};
	}

	async stopMessageControl(request: ControlIdentity): Promise<ControlResult<StopMessageControlResult>> {
		if (
			!request ||
			typeof request.sessionId !== "string" ||
			typeof request.runtimeId !== "string" ||
			typeof request.requestId !== "string"
		)
			return failure("invalid_payload", "Stop request identity is invalid");
		const entry = this.registry.get(request.sessionId);
		if (!entry) return failure("not_found", "Session is not active");
		if (entry.readOnly) return failure("read_only", "Session is read-only");
		if (!entry.messageControl) return failure("not_found", "Message control is unavailable");
		const current = projectControlSnapshot(entry.messageControl.getSnapshot());
		if (
			request.sessionId !== entry.session.sessionId ||
			request.runtimeId !== current.runtimeId ||
			!request.requestId
		)
			return failure("stale_runtime", "Message control identity is invalid", current);
		const result =
			entry.messageControlAdapter?.stop(request) ?? failure("not_found", "Message control is unavailable");
		return projectControlResult(result);
	}

	async prompt(
		sessionId: string,
		text: string,
		images?: ImageInput[],
		document?: ComposerDocument,
	): Promise<PromptAck> {
		const entry = this.requireWritable(sessionId);
		log.info("prompt", sessionId, { text: text.slice(0, 120), images: images?.length ?? 0 });
		let acceptedText = text;
		let expandPromptTemplates: boolean | undefined;
		let draft:
			| {
					text: string;
					document?: ComposerDocument;
					attachments: string[];
					quotes: string[];
					slashCommand: string | null;
			  }
			| undefined;
		if (document) {
			const bridge = composerInputBridge(entry.session.resourceLoader);
			if (!bridge) throw new Error("Composer input adapter is unavailable");
			const submission = await bridge.prepareSubmission(entry.session.resourceLoader, document, {
				promptTemplates: entry.session.promptTemplates,
				isExtensionCommand: (name) => Boolean(entry.session.extensionRunner?.getCommand(name)),
			});
			acceptedText = submission.text;
			expandPromptTemplates = submission.expandPromptTemplates;
			draft = {
				text: submission.cleanText,
				document: submission.prepared.document,
				attachments: [],
				quotes: [],
				slashCommand: null,
			};
		}
		return new Promise<PromptAck>((resolve, reject) => {
			entry.session
				.prompt(acceptedText, {
					// 运行中发送走 followUp 排队（agent 完成后自动投递；steer 打断暂不支持）
					// SDK 要求 streaming 时必传 streamingBehavior，否则抛错
					streamingBehavior: "followUp",
					...(expandPromptTemplates !== undefined ? { expandPromptTemplates } : {}),
					...(draft ? { draft } : {}),
					images: images?.map((image) => ({
						type: "image" as const,
						data: image.data,
						mimeType: image.mimeType,
					})),
					preflightResult: (disposition) => resolve({ disposition }),
				})
				.then(
					// settled 回调内的 prompt 可能先返回、稍后才执行；无 preflight 不能猜作 handled。
					() => resolve({ disposition: "unknown" }),
					(err) => reject(err),
				);
		});
	}

	/** SDK 补丁公开入口：目标核验/同步占位/持久化排除失败响应均由会话层完成。 */
	async retryLastFailedTurn(sessionId: string, ref: { timestamp: number; entryId: string }): Promise<void> {
		const entry = this.requireWritable(sessionId);
		log.info("retry failed turn", sessionId, ref);
		// 与 prompt 一样只等待受理；不把一整轮执行挂在 IPC 上，也不吞掉 preflight 拒绝。
		await new Promise<void>((resolve, reject) => {
			entry.session.retryLastFailedTurn(ref, { preflightResult: () => resolve() }).then(resolve, reject);
		});
	}

	async abort(sessionId: string): Promise<void> {
		const entry = this.registry.get(sessionId);
		if (!entry) return;
		log.info("abort", sessionId);
		await entry.session.abort();
	}

	/** LAN 远程写端点前置检查（registry 直查，无磁盘 IO）。 */
	checkSessionWritable(sessionId: string): "ok" | "not_found" | "read_only" {
		const entry = this.registry.get(sessionId);
		if (!entry) return "not_found";
		if (entry.readOnly) return "read_only";
		return "ok";
	}

	/** 清空运行中排队消息（steer+followUp 都清），返回被清内容；无会话返回空 */
	async clearQueue(sessionId: string) {
		const entry = this.registry.get(sessionId);
		if (!entry) return { steering: [], followUp: [], steeringInputs: [], followUpInputs: [] };
		log.info("clearQueue", sessionId);
		const cleared = entry.session.clearQueue();
		const toInput = (text: string) => {
			const document = composerQueueDocument(text);
			return { text: composerQueueText(text), ...(document ? { document } : {}) };
		};
		return {
			steering: cleared.steering.map(composerQueueText),
			followUp: cleared.followUp.map(composerQueueText),
			steeringInputs: cleared.steering.map(toInput),
			followUpInputs: cleared.followUp.map(toInput),
		};
	}

	/** 当前排队的 followUp 消息文本；无会话返回空 */
	async getFollowUpMessages(sessionId: string): Promise<string[]> {
		const entry = this.registry.get(sessionId);
		if (!entry) return [];
		return entry.session.getFollowUpMessages().map(composerQueueText);
	}

	private serializeModelWrite<T>(reg: RegisteredSession, fn: () => Promise<T>): Promise<T> {
		const prev = this.modelSettingWrites.get(reg) ?? Promise.resolve();
		const next = prev.catch(() => undefined).then(fn);
		this.modelSettingWrites.set(reg, next);
		return next;
	}

	async setModel(sessionId: string, provider: string, modelId: string): Promise<{ thinkingLevel: string }> {
		const entry = this.requireWritable(sessionId);
		return this.serializeModelWrite(entry, async () => {
			const runtime = await this.getModelRuntime();
			const model = runtime.getModel(provider, modelId);
			if (!model) throw new Error(`Model not found: ${provider}/${modelId}`);
			await entry.session.setModel(model, { preserveThinkingLevel: true });
			entry.modelFallbackMessage = undefined;
			return { thinkingLevel: entry.session.thinkingLevel };
		});
	}

	async setThinkingLevel(sessionId: string, level: string): Promise<{ thinkingLevel: string }> {
		const entry = this.requireWritable(sessionId);
		return this.serializeModelWrite(entry, async () => {
			entry.session.setThinkingLevel(level as ThinkingLevel);
			return { thinkingLevel: entry.session.thinkingLevel };
		});
	}

	async compact(sessionId: string, customInstructions?: string): Promise<void> {
		const entry = this.requireWritable(sessionId);
		log.info("compact", sessionId);
		await entry.session.compact(customInstructions);
	}

	async getStats(sessionId: string): Promise<SessionStats> {
		const entry = this.requireSession(sessionId);
		const stats = entry.session.getSessionStats();
		return {
			inputTokens: stats.tokens.input,
			outputTokens: stats.tokens.output,
			cost: stats.cost,
		};
	}

	/** 每会话事件速率快照（心跳/临终快照数据源）：最近 60s 每秒事件数 + 最近事件时刻。
	 * 顺带回收已结束会话（subagent 子会话不走 closeSession）的残留条目。 */
	getEventRates(): Map<string, { window60s: number[]; lastEventAt: number }> {
		this.eventRates.prune((id) => this.registry.has(id));
		return this.eventRates.snapshot();
	}

	/** 全部活跃会话的运行态快照（只读观察者用）。 */
	listActiveSessionRuntime(): { sessionId: string; streaming: boolean; compacting: boolean }[] {
		return this.registry.list().map(({ session }) => ({
			sessionId: session.sessionId,
			streaming: session.isStreaming,
			compacting: session.isCompacting,
		}));
	}

	/** 全部未决权限请求的只读快照（LAN Observer 等被动观察者用）。 */
	/** 全部未决权限请求快照（含 requestId；LAN 观察/远程应答与桌面共用） */
	getPendingPermissionRequests(): PermissionRequest[] {
		return this.registry.list().flatMap(({ gate }) => gate.listPending());
	}

	/** 当前模型上下文使用情况；刚压缩后 tokens 未知（null），会话无模型时 percent 为 null */
	async getContextUsage(sessionId: string): Promise<ContextUsageInfo | null> {
		const entry = this.requireSession(sessionId);
		const usage = entry.session.getContextUsage();
		if (!usage) return null;
		return { tokens: usage.tokens, contextWindow: usage.contextWindow, percent: usage.percent };
	}

	/** opencode-go 套餐额度（实现在 settings/quota.ts：TTL 缓存 + 官方 API） */
	async getQuota(): Promise<QuotaInfo | null> {
		return this.quota.get();
	}

	/** 列出斜杠命令：内置（标记 supported）+ prompt 模板 + skill + 扩展命令 */
	async listSlashCommands(sessionId: string): Promise<SlashCommandInfo[]> {
		return slashCommandsForSession(this.requireSession(sessionId).session);
	}

	/**
	 * 无会话列出斜杠命令（draft 新会话的补全数据源）：三类命令都只依赖
	 * DefaultResourceLoader（扩展命令在加载期注册进 ext.commands），无需建会话。
	 * 信任未决的项目不弹窗、按不信任只加载用户级资源（弹窗已在选目录时前置）。
	 */
	async listSlashCommandsForCwd(cwd?: string): Promise<SlashCommandInfo[]> {
		const target = cwd || this.options.defaultCwd || process.cwd();
		const { resourceLoader } = await this.projectLoader.load(target, { askTrust: false });
		return slashCommandsForLoader(resourceLoader);
	}

	/** 项目信任前置决策（添加项目/切换 draft cwd 时由 renderer 调用） */
	async ensureProjectTrust(cwd: string): Promise<boolean> {
		return this.projectLoader.ensureTrust(cwd);
	}

	/** 扩展显示名：`<inline:N>` 原样，目录式扩展取最后一段（剥 index.ts 后缀） */
	private extensionDisplayName(path: string): string {
		const cleaned = path.replace(/\/index\.(ts|js)$/, "");
		const base = cleaned.split("/").filter(Boolean).pop();
		return base ?? path;
	}

	/** 读取会话已加载的资源（skills/扩展；设置页展示用） */
	async getLoadedResources(sessionId: string): Promise<LoadedResources> {
		const entry = this.requireSession(sessionId);
		const session = entry.session;
		const skillResult = session.resourceLoader.getSkills();
		const extResult = session.resourceLoader.getExtensions();
		return {
			skills: skillResult.skills.map((skill) => ({
				name: skill.name,
				description: skill.description,
				scope: skill.sourceInfo.scope,
				source: skill.sourceInfo.source,
				path: skill.filePath,
				disableModelInvocation: skill.disableModelInvocation,
			})),
			skillDiagnostics: skillResult.diagnostics.map((d) => ({
				type: d.type,
				message: d.message,
				path: d.path,
			})),
			extensions: extResult.extensions.map((ext) => ({
				name: this.extensionDisplayName(ext.path),
				path: ext.path,
				scope: ext.sourceInfo.scope,
				source: ext.sourceInfo.source,
				hidden: ext.hidden === true,
				toolsCount: ext.tools.size,
				tools: [...ext.tools.keys()],
				commands: [...ext.commands.keys()],
				flagsCount: ext.flags.size,
				shortcutsCount: ext.shortcuts.size,
			})),
			// 未接的官方内置扩展（如 llama.cpp 没有从包根导出）只降级为 info：不弹红、不阻塞会话。
			// 官方一旦导出 builtInExtensions，把对应工厂补进 project/builtin-extensions.ts 即可消掉这条。
			extensionErrors: extResult.errors.map((item) => ({
				...item,
				level: item.error.startsWith("Unknown built-in extension: builtin:")
					? ("info" as const)
					: ("error" as const),
			})),
		};
	}

	/**
	 * 设置会话显示名：活跃会话走 SDK（自动发 session_info_changed）；历史会话离线写会话文件（无事件，渲染端本地更新标题）。
	 * 历史会话优先 `SessionManager.findById(cwd, id)` 精确查表（1.0.4 新增：只扫该项目的会话目录、
	 * 不加载正文），替掉原来的 `listAllSessions()` 全量枚举（会话多时读全部 header，数百毫秒）。
	 */
	async setSessionName(sessionId: string, name: string, cwd?: string): Promise<void> {
		const entry = this.registry.get(sessionId);
		if (entry) {
			if (entry.readOnly) throw new Error("Session is read-only (subagent transcript)");
			// 新建未发消息的会话改名**是合法操作**：sessionFile（路径）建会话时就有，SDK 把 session_info
			// 追加进内存 fileEntries，首条 user 消息落盘时一起写入（不丢名）。所以这里不加 !sessionFile 拦。
			entry.session.setSessionName(name);
			return;
		}
		// 历史会话（顶栏没打开的）：离线追加 session_info（与 CLI /name 同源）
		const file = await this.findUnloadedSessionFile(sessionId, cwd);
		if (!file) throw new Error(`Session not found: ${sessionId}`);
		// subagent 产物会话只读（与 listAllSessions 的 readOnly 判定同一谓词）
		if (isSubagentSessionPath(file)) throw new Error("Session is read-only (subagent transcript)");
		renameSessionFile(file, name);
	}

	/**
	 * 未加载会话的文件路径：给了 cwd 就 `SessionManager.findById` 精确查表（只扫该项目的会话目录），
	 * 否则回退全量枚举。
	 *
	 * 为何保留枚举兜底：LAN 历史透视（`/api/sessions/:id/transcript` → `peekSessionMessages`）只有
	 * sessionId —— 路由是纯 id 形式，服务端拿不到会话的 cwd；要让 LAN 也走精确查表得给路由加
	 * `?cwd=`（LAN 网页端手上确实有 brief.cwd）并改客户端，为这点延迟收益改 LAN 协议不划算
	 * （已与 review 确认保留兜底）。UI 热路径（改名）永远带 cwd，不会走到枚举。
	 */
	private async findUnloadedSessionFile(sessionId: string, cwd?: string): Promise<string | undefined> {
		if (cwd) {
			const file = SessionManager.findById(cwd, sessionId);
			if (file) return file;
		}
		return (await this.listAllSessions()).find((s) => s.sessionId === sessionId)?.sessionFile;
	}

	/** 导出会话内容（HTML/JSONL）；返回文件内容，由调用方保存 */
	async exportSession(sessionId: string, format: "html" | "jsonl"): Promise<string> {
		const entry = this.requireSession(sessionId);
		if (format === "jsonl") {
			const manager = entry.session.sessionManager;
			return [manager.getHeader(), ...manager.getBranch()]
				.filter(Boolean)
				.map((item) => JSON.stringify(item))
				.join("\n");
		}
		const dir = await mkdtemp(join(tmpdir(), "percho-export-"));
		try {
			const file = await entry.session.exportToHtml(join(dir, "session.html"));
			return sanitizeExportedHtml(await readFile(file, "utf8"));
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}

	/** renderer 已落下首份完整历史；放行启动期频道 watcher + 离线对账。 */
	markSessionHistoryReady(sessionId: string): void {
		if (this.registry.has(sessionId)) this.historyGate.ack(sessionId);
	}

	/** 同步读取会话当前分支：运行中子代理读内存实时分支，已结束只读子代理重读磁盘最新分支 */
	private sessionBranch(entry: RegisteredSession): SessionEntry[] {
		const live = this.runningSubagents.get(entry.session.sessionId);
		if (live) return live.getBranch();
		const file = entry.session.sessionFile ?? entry.subagentFile;
		if (entry.readOnly && file && existsSync(file)) {
			return SessionManager.open(file).getBranch();
		}
		return entry.session.sessionManager.getBranch();
	}

	/** Read the initial bounded history page and pin a cursor to this live session instance. */
	getSessionHistoryWindow(sessionId: string): SessionHistoryWindow {
		const entry = this.requireSession(sessionId);
		if (entry.readOnly) this.viewedSubagentId = sessionId;
		const branch = this.sessionBranch(entry);
		const leaf = branch.at(-1)?.id ?? entry.session.sessionManager.getLeafId() ?? "root";
		const pager = new SessionHistoryPager({
			sessionId,
			instanceId: randomUUID(),
			version: `${leaf}:${branch.length}`,
			entries: branch,
			// 预算只数轻量 entry；base64 图片另走 getSessionHistoryImage 懒加载。
			measureEntry: measureEntryWithoutImageData,
		});
		const snapshot: HistorySnapshot = {
			owner: entry,
			pager,
			images: new HistoryImageStore({ sessionId, generation: pager.generation }),
		};
		this.historyPagers.set(sessionId, snapshot);
		const window = this.projectHistoryPage(snapshot, pager.tail());
		const liveHandle = this.runningSubagents.get(sessionId);
		if (entry.readOnly && liveHandle?.isStreaming()) {
			return { ...window, live: { agentActive: true } };
		}
		return window;
	}

	/** Read an older page from the pinned snapshot; stale or cross-instance cursors fail closed. */
	getSessionHistoryPage(sessionId: string, cursor: string): SessionHistoryWindow {
		const entry = this.requireSession(sessionId);
		const snapshot = this.historyPagers.get(sessionId);
		if (!snapshot || snapshot.owner !== entry) {
			throw new HistoryCursorError("no history snapshot is active for this session instance");
		}
		return this.projectHistoryPage(snapshot, snapshot.pager.older(cursor));
	}

	/** 桌面通知用：按 sessionId 取已加载会话的元信息（未加载返回 undefined，不抛错） */
	getSessionMeta(sessionId: string): SessionMeta | undefined {
		const entry = this.registry.get(sessionId);
		return entry ? this.catalogMeta(this.registry.toMeta(entry)) : undefined;
	}

	/** Navigation is deliberately scoped to the page generation requested by the renderer. */
	getSessionNavigation(sessionId: string, generation: string): SessionNavigationEntry[] {
		const owner = this.requireSession(sessionId);
		const snapshot = this.historyPagers.get(sessionId);
		if (snapshot?.owner !== owner || snapshot.pager.generation !== generation) {
			throw new HistoryCursorError("navigation snapshot is no longer active");
		}
		return snapshot.pager.navigation();
	}

	/**
	 * Resolve one lazily referenced history image. Only the exact live session instance and the
	 * snapshot generation that issued the id can resolve it; arbitrary / cross-generation refs
	 * return null. Bytes come from the in-memory snapshot, never from a filesystem path.
	 */
	getSessionHistoryImage(ref: HistoryImageRef): ImageInput | null {
		if (!ref || typeof ref !== "object") return null;
		if (typeof ref.sessionId !== "string" || typeof ref.imageId !== "string") return null;
		const snapshot = this.historyPagers.get(ref.sessionId);
		if (!snapshot) return null;
		if (this.registry.get(ref.sessionId) !== snapshot.owner) return null;
		return snapshot.images.get(ref);
	}

	/** 页面投影：完整 turn → SessionMessage，再把图片换成引用（图片字节留在 backend）。 */
	private projectHistoryPage(snapshot: HistorySnapshot, page: HistoryPage): SessionHistoryWindow {
		const messages = stripHistoryImages(toBranchSessionMessages(page.entries, this.branchMessageOptions), {
			startIndex: page.startIndex,
			store: snapshot.images,
		});
		return {
			messages,
			hasOlder: page.hasOlder,
			...(page.cursor ? { cursor: page.cursor } : {}),
			startIndex: page.startIndex,
			generation: page.generation,
		};
	}

	/** 读取会话树当前分支的完整历史（compaction 只裁模型上下文，不裁 UI 历史） */
	async getSessionMessages(sessionId: string): Promise<SessionMessage[]> {
		const entry = this.requireSession(sessionId);
		return toBranchSessionMessages(this.sessionBranch(entry), this.branchMessageOptions);
	}

	/** 悬停专用只读入口：精确定位，不加载/创建实例，不走全项目枚举兜底。 */
	async getSessionHoverPreview(
		sessionId: string,
		cwd: string,
		liveRuns?: SessionHoverLiveRun[],
		childrenOffset = 0,
	): Promise<SessionHoverPreviewResult> {
		if (typeof sessionId !== "string" || !sessionId.trim() || typeof cwd !== "string" || !cwd.trim()) {
			return { status: "unavailable", sessionId, reason: "identity_mismatch" };
		}
		if (!Number.isSafeInteger(childrenOffset) || childrenOffset < 0) {
			return { status: "unavailable", sessionId, reason: "identity_mismatch" };
		}
		const getLoadedSession = (id: string) => {
			const loaded = this.registry.get(id);
			return loaded ? { cwd: loaded.cwd, manager: loaded.session.sessionManager } : undefined;
		};
		const entry = this.registry.get(sessionId);
		if (entry)
			return previewLoadedSession(
				sessionId,
				cwd,
				entry.cwd,
				entry.session.sessionManager,
				liveRuns,
				childrenOffset,
				getLoadedSession,
				this.branchMessageOptions.resolveBackgroundBatch,
			);
		try {
			const file = SessionManager.findById(cwd, sessionId);
			if (!file) return { status: "unavailable", sessionId, reason: "not_found" };
			return await previewSessionFile(sessionId, cwd, file, childrenOffset, getLoadedSession);
		} catch {
			return { status: "unavailable", sessionId, reason: "read_failed" };
		}
	}

	/**
	 * LAN 历史会话只读透视：活跃会话走 registry（同 getSessionMessages）；
	 * 未打开的会话纯解析文件（不开 SessionManager，零副作用零写盘）。不存在返回 null。
	 */
	async peekSessionMessages(sessionId: string, cwd?: string): Promise<SessionMessage[] | null> {
		if (this.registry.get(sessionId)) return this.getSessionMessages(sessionId);
		const file = await this.findUnloadedSessionFile(sessionId, cwd);
		if (!file) return null;
		try {
			const content = await readFile(file, "utf8");
			return readSessionMessagesFromContent(content, this.branchMessageOptions);
		} catch {
			return null;
		}
	}

	/**
	 * 读取会话当前 todo 列表：扫**会话分支**（`getBranch()` = 权威历史，含被压缩掉的部分）
	 * 找最后一条 todo 工具结果的 details。没有返回 []。
	 * 1.0.4 起**不能**再扫 `session.messages`：那是 `agent.state.messages` = 压缩后的请求投影，
	 * 压缩一发生 todo 工具结果就没了（旧实现靠 todo-reminder 注入的 custom message 兜底，
	 * 但那条只在 wire 上、不落 entry；现在 reminder 只服务模型上下文）。
	 */
	async getTodos(sessionId: string): Promise<TodoItem[]> {
		const entry = this.requireSession(sessionId);
		const branch = entry.session.sessionManager.getBranch();
		for (let i = branch.length - 1; i >= 0; i--) {
			const item = branch[i];
			if (item?.type !== "message") continue;
			const m = item.message as RawMessage;
			if (m.role === "toolResult" && m.toolName === TODO_TOOL_NAME && !m.isError) {
				const todos = extractTodos(m.details);
				if (todos) return todos;
			}
		}
		return [];
	}

	/**
	 * 在指定 assistant 消息处分叉：新会话文件以其为结尾（原文件与原会话都保留），
	 * 打开新会话并返回其 meta（调用方决定新开会话标签还是原位切换）。
	 * ref.entryId 精确定位；缺省时按 ref.text 从分支尾部向前匹配最近一条同文 assistant 消息
	 * （刚完成的流式消息还没有 entryId，走文本兜底）。
	 */
	async forkSession(sessionId: string, ref: { entryId?: string; text?: string }): Promise<SessionMeta> {
		const entry = this.requireWritable(sessionId);
		if (entry.session.isStreaming || entry.session.isCompacting) {
			throw new Error("Cannot fork while the agent is running or context is compacting");
		}
		const sourceManager = entry.session.sessionManager;
		const targetId = resolveForkEntryId(sourceManager, ref);
		const file = sourceManager.getSessionFile();
		if (!file || !existsSync(file)) {
			throw new Error("This session has not been saved yet. Send a message first.");
		}
		// 在新打开的 manager 上分叉，避免动当前会话的 manager 状态
		const forkedManager = SessionManager.open(file, sourceManager.getSessionDir());
		const newPath = forkedManager.createBranchedSession(targetId);
		if (!newPath) throw new Error("Failed to create forked session");
		log.info("fork session", sessionId, { targetId, newPath });
		return this.openSession(newPath);
	}

	/** 撤回的 custom entry 标记类型：追加在回退点后使 leaf 移动落盘持久（重启后撤回仍生效） */
	static readonly RECALLED_MARKER_TYPE = "message-recalled";

	/**
	 * 撤回一条用户消息：navigateTree 把会话 leaf 回退到该消息之前（被撤回内容在文件中
	 * 保留为侧枝，不删除），同时重建内存 LLM 上下文；随后追加 message-recalled custom entry
	 * （不进上下文、不进消息列表）把 leaf 移动持久化，避免重启后旧分支回来。
	 * 文本与图片从目标 entry 提取后返回，调用方放回输入框继续编辑。
	 *
	 * ❗ 纪律（1.0.4）：**任何直接改 SessionManager leaf 的路径**（branch/resetLeaf/navigateTree 之外的
	 * 手写回退）都必须在改完 leaf 后自己调 `session.refreshContext()`——navigateTree 内部末尾会刷，
	 * 绕过它就没别人刷，`session.messages`（= agent.state.messages，UI messageCount 与 compaction 判定都读它）
	 * 会停在旧值 = 幽灵消息。本文件只有下面的「悬挂用户消息」分支属于这类，新增请照此办理。
	 */
	async recallMessage(
		sessionId: string,
		ref: { entryId?: string; text?: string; timestamp?: number },
	): Promise<{ text: string; images: ImageInput[]; document?: ComposerDocument }> {
		const entry = this.requireWritable(sessionId);
		if (entry.session.isStreaming || entry.session.isCompacting) {
			throw new Error("Cannot recall while the agent is running or context is compacting");
		}
		const sm = entry.session.sessionManager;
		const targetId = resolveRecallEntryId(sm, ref);
		const target = sm.getEntry(targetId) as Extract<SessionEntry, { type: "message" }>;
		const message = target.message as RawMessage;
		// 文本/图片从目标 entry 提取（navigateTree 只返回 editorText，图片会丢）
		const sourceText = blockText(message.content);
		const document = readComposerDocument(message);
		const invocation = document ? null : parseExpandedSkillInvocation(sourceText);
		const text = document
			? composerDocumentText(document)
			: invocation
				? formatSkillCommand(invocation)
				: sourceText;
		const images = blockImages(message.content);
		if (sm.getLeafId() === targetId) {
			// 悬挂的用户消息（发出后无任何回复，entry 即当前 leaf）：navigateTree 视为 no-op，
			// 手动回退 leaf。
			// 1.0.4 起不要再手写 `agent.state.messages = sm.buildSessionContext().messages`：
			// 请求上下文由 SessionManager 投影在 prepareRequest 里逐次重建（SDK 内部 _refreshFinalizedContext 收尾）。
			if (target.parentId) sm.branch(target.parentId);
			else sm.resetLeaf();
			// 但这条分支绕过了 navigateTree 的收尾（navigateTree 末尾会 _refreshFinalizedContext），
			// 不刷新会让 session.messages（= agent.state.messages）停在撤回前：下一轮 prompt 的
			// compaction 判定（_findLastAssistantMessage）与 UI 的 messageCount 会读到幽灵消息。
			// 用官方公开原语刷新（与 navigateTree 内部同一件事）。
			entry.session.refreshContext();
		} else {
			const result = await entry.session.navigateTree(targetId);
			if (result.cancelled) throw new Error("Recall was cancelled by an extension");
		}
		// 持久化回退点：custom entry 不参与 LLM 上下文，只把 leaf 移动写进文件
		// （否则撤回只存在内存，重启后旧分支回来）
		sm.appendCustomEntry(PiBackend.RECALLED_MARKER_TYPE, { recalledEntryId: targetId });
		log.info("recall message", sessionId, { targetId });
		return { text, images, ...(document ? { document } : {}) };
	}

	async listModels(): Promise<AvailableModel[]> {
		await this.prewarmAntigravityProvider();
		const [providers, prefs, runtime] = await Promise.all([
			this.settings.listProviders(),
			this.modelPrefs.getPrefs(),
			this.getModelRuntime(),
		]);
		return providers.flatMap((provider) =>
			provider.configured
				? provider.models
						.filter((model) => isModelVisible(prefs, provider.id, model.id))
						.map((model) => {
							// 该模型实际支持的思考深度（SDK 按 reasoning/thinkingLevelMap 判定；不推理的模型只有 off）
							// + 图片输入能力（input 含 image；查不到则缺省，UI fail-open）
							let thinkingLevels: string[] | undefined;
							let imageInput: boolean | undefined;
							try {
								const m = runtime.getModel(provider.id, model.id);
								if (m) {
									thinkingLevels = getSupportedThinkingLevels(m);
									imageInput = m.input.includes("image");
								}
							} catch {
								thinkingLevels = undefined;
								imageInput = undefined;
							}
							return {
								provider: provider.id,
								providerName: provider.name,
								id: model.id,
								label: model.name,
								authed: true,
								thinkingLevels,
								imageInput,
							};
						})
				: [],
		);
	}

	async listSubagents(): Promise<SubagentInfo[]> {
		const agents = await discoverAgents(this.options.defaultCwd ?? process.cwd(), { projectTrusted: false });
		return agents
			.filter((agent) => agent.source !== "project")
			.map(({ name, description, source, thinking, thinkingWarning, denyWarnings }) => ({
				name,
				description,
				source: source === "builtin" ? "builtin" : "user",
				...(thinking ? { thinking } : {}),
				...(thinkingWarning ? { thinkingWarning } : {}),
				...(denyWarnings && denyWarnings.length > 0 ? { denyWarnings } : {}),
			}));
	}

	onEvent(handler: (sessionId: string, event: SessionEvent) => void): () => void {
		return this.eventEmitter.subscribe(({ sessionId, event }) => handler(sessionId, event));
	}

	onPermissionRequest(handler: (req: PermissionRequest) => void): () => void {
		return this.permissionEmitter.subscribe(handler);
	}

	/** 权限请求被桌面端实际应答后通知被动观察者。 */
	onPermissionResolved(handler: (result: PermissionResolved) => void): () => void {
		return this.permissionResolvedEmitter.subscribe(handler);
	}

	onTrustRequest(handler: (req: TrustRequest) => void): () => void {
		return this.trustEmitter.subscribe(handler);
	}

	/** MCP 运行态变化订阅（每 server 的工具 + 失效原因 + 全局提示；main 转发 renderer 面板用） */
	onMcpServersChanged(handler: (payload: McpServersChangedPayload) => void): () => void {
		return this.mcpServersChangedEmitter.subscribe(handler);
	}

	onLoginEvent(handler: (payload: LoginEventPayload) => void): () => void {
		return this.loginEmitter.subscribe(handler);
	}

	/**
	 * MCP 配置列表（spec §5：全局 + 项目级；项目级仅受信时读）。
	 * 只做 JSON 读写 + 形状校验，连接与 `${VAR}` 展开都交给官方 mcp 扩展。
	 */
	async getMcpConfig(
		options: { cwd?: string; instanceId?: string | null } = {},
	): Promise<McpConfigListResult> {
		const cwd = options.cwd;
		const config = await listMcpServers({
			cwd,
			projectTrusted: this.isProjectTrusted(cwd),
		});
		return projectMcpRuntime(
			{ ...config, contextCwd: cwd, restartRequired: this.mcpRestartRequired },
			this.mcpRuntime.snapshot(),
			options.instanceId,
		);
	}

	/** 批量导入 JSON 配置，只在重启后生效。 */
	async importMcpServers(input: { json: string; cwd?: string }): Promise<McpMutationResult> {
		const cwd = input.cwd;
		await importMcpServers({ json: input.json, cwd }, { projectTrusted: this.isProjectTrusted(cwd) });
		this.mcpRestartRequired = true;
		return { config: await this.getMcpConfig({ cwd }) };
	}

	/** 新增或编辑配置，只在重启后生效。 */
	async upsertMcpServer(input: McpUpsertInput): Promise<McpMutationResult> {
		const cwd = input.cwd;
		if (input.scope === "project" && !cwd) throw new Error("项目级 MCP 配置需要项目目录");
		const projectTrusted = this.isProjectTrusted(cwd);
		await upsertMcpServer({ ...input, cwd }, { projectTrusted });
		this.mcpRestartRequired = true;
		return { config: await this.getMcpConfig({ cwd }) };
	}

	/** 删除配置，不改变现有连接。 */
	async removeMcpServer(input: {
		scope: "user" | "project";
		cwd?: string;
		name: string;
	}): Promise<McpMutationResult> {
		const cwd = input.cwd;
		if (input.scope === "project") {
			if (!cwd) throw new Error("项目级 MCP 配置需要项目目录");
			if (!this.isProjectTrusted(cwd)) throw new Error("项目未受信，不能修改 MCP 配置");
		}
		await removeMcpServer({ ...input, cwd, projectTrusted: this.isProjectTrusted(cwd) });
		this.mcpRestartRequired = true;
		return { config: await this.getMcpConfig({ cwd }) };
	}

	/** 对指定运行实例中的单台 server 发起原生重连（/mcp reconnect <name>）。 */
	async reconnectMcpServer(input: { instanceId: string; name: string }): Promise<void> {
		const instance = this.mcpRuntime
			.snapshot()
			.instances.find((item) => item.instanceId === input.instanceId);
		const entry = instance && this.registry.get(instance.sessionId);
		if (!instance || !entry || entry.readOnly || this.disposed || this.sessionDisposals.has(entry))
			throw new Error("MCP 实例已失效，请重新选择会话");
		const server = instance.servers.find((item) => item.name === input.name);
		if (!instance.available || !server || !isMcpReconnectable(server.state))
			throw new Error("MCP 服务器当前无法重连，请等待连接完成或检查服务器状态");
		if (!entry.session.extensionRunner.getCommand("mcp")) throw new Error("MCP 重连命令不可用");
		// 忙碌时 `prompt()` 会静默把维护命令排进用户消息队列（还会混进用户可见历史），
		// 而这里又先返回成功 —— 必须要求真正空闲，不能把排队当完成。
		if (!entry.session.isIdle) throw new Error("会话正在运行，请等当前回合结束后再重连 MCP 服务器");
		{
			const lease = entry.session.tryAcquireIdleLease();
			if (!lease) throw new Error("会话正在切换，请稍后重试 MCP 重连");
			lease.release();
		}
		await entry.session.prompt(`/mcp reconnect ${input.name}`);
		const result = this.mcpRuntime
			.snapshot()
			.instances.find((item) => item.instanceId === input.instanceId)
			?.servers.find((item) => item.name === input.name);
		if (!result || this.disposed || this.sessionDisposals.has(entry))
			throw new Error("MCP 实例已失效，请重新选择会话");
		if (["failed", "needs-auth", "disconnected", "closed", "disabled"].includes(result.state ?? ""))
			throw new Error(result.error || "MCP 服务器重连失败");
	}

	/** 对指定运行实例中的单台 server 发起 OAuth 登录（/mcp login <name>）。 */
	async mcpLogin(input: { instanceId: string; name: string }): Promise<void> {
		const instance = this.mcpRuntime
			.snapshot()
			.instances.find((item) => item.instanceId === input.instanceId);
		const entry = instance && this.registry.get(instance.sessionId);
		if (!instance || !entry || entry.readOnly || this.disposed || this.sessionDisposals.has(entry))
			throw new Error("MCP 实例已失效，请重新选择会话");
		if (
			!instance.available ||
			!instance.servers.some((server) => server.name === input.name && server.state === "needs-auth")
		)
			throw new Error("MCP 服务器当前不需要登录或状态不可用");
		if (!this.options.openExternal) throw new Error("此环境无法打开授权页面，请在服务器侧使用维护入口登录");
		if (!entry.session.extensionRunner.getCommand("mcp")) throw new Error("MCP 登录命令不可用");
		// 同重连：忙碌时登录命令会被排进用户队列，这里却已返回成功。
		if (!entry.session.isIdle) throw new Error("会话正在运行，请等当前回合结束后再登录 MCP 服务器");
		{
			const lease = entry.session.tryAcquireIdleLease();
			if (!lease) throw new Error("会话正在切换，请稍后重试 MCP 登录");
			lease.release();
		}
		await entry.session.prompt(`/mcp login ${input.name}`);
	}

	/**
	 * 项目是否受信（项目级 mcp.json 只在受信项目读，与官方 trust-manager 同款）。
	 * **同步且无副作用**：列表型 API 不能在这里弹信任窗（那是 session 打开时的行为）——
	 * 已存决策为准；未决且项目确有需信任资源时，只有 default `always` 才算受信（否则面板显示「未受信」）。
	 */
	private isProjectTrusted(cwd: string | undefined): boolean {
		if (!cwd) return false;
		if (!hasTrustRequiringProjectResources(cwd)) return true; // 没有项目级资源 = 无需信任
		const decision = this.trustStore.get(cwd);
		if (decision !== null) return decision;
		const settingsManager = SettingsManager.create(cwd, getAgentDir(), { projectTrusted: false });
		return settingsManager.getDefaultProjectTrust() === "always";
	}

	/**
	 * 包安装/卸载使用的空闲会话重载实现。
	 * `cwd` 给定 = 只重载该项目下的会话（项目级配置只影响它们）；缺省 = 全局配置，重载全部。
	 *
	 * ❗**必须跳过运行中的会话**：`AgentSession.reload()` 内部既没有 `isStreaming` 守卫也不 abort
	 * 在跑的 turn，却会 `emitSessionShutdown` —— 官方 mcp 扩展收到就关掉全部连接、旧 runner 被
	 * invalidate。用户在别的会话跑长任务时顺手改一下 MCP 配置，就会静默打断那个任务
	 * （失败还被 catch 吞掉 → 用户视角"点了没反应"）。跳过并把名单回给 UI（空闲后生效）。
	 * 与 `forkSession` 用的同一把守卫。
	 */
	private async reloadIdleSessions(cwd: string | undefined): Promise<SessionReloadReport> {
		const skipped: SessionReloadReport["skipped"] = [];
		let reloaded = 0;
		for (const entry of this.registry.list()) {
			if (entry.readOnly || (cwd && entry.cwd !== cwd)) continue;
			const { isStreaming, isCompacting } = entry.session;
			if (isStreaming || isCompacting) {
				skipped.push({
					sessionId: entry.session.sessionId,
					reason: isStreaming ? "streaming" : "compacting",
				});
				continue;
			}
			try {
				await entry.session.reload();
				this.mcpOwners.get(entry.modeRef)?.ensurePresent();
				reloaded++;
			} catch (err) {
				log.warn("session reload failed", entry.session.sessionId, err);
			}
		}
		return { reloaded, skipped };
	}

	/** 扩展对话框请求/结算/通知/草稿预填订阅（main 进程转发 renderer 用） */
	onExtensionDialogRequest(handler: (req: ExtensionDialogRequest) => void): () => void {
		return this.extensionDialogRequestEmitter.subscribe(handler);
	}

	onExtensionDialogResolved(handler: (result: ExtensionDialogResolved) => void): () => void {
		return this.extensionDialogResolvedEmitter.subscribe(handler);
	}

	onExtensionNotify(handler: (event: ExtensionNotifyEvent) => void): () => void {
		return this.extensionNotifyEmitter.subscribe(handler);
	}

	onExtensionEditorText(handler: (event: ExtensionEditorTextEvent) => void): () => void {
		return this.extensionEditorTextEmitter.subscribe(handler);
	}

	/** renderer 应答扩展对话框（requestId 含 sessionId 全局唯一；非本宿主实例静默忽略，仿 respondPermission 遍历） */
	respondExtensionDialog(requestId: string, answer: ExtensionDialogRespond): void {
		for (const { dialogs } of this.registry.list()) {
			dialogs.respond(requestId, answer);
		}
	}

	respondPermission(requestId: string, answer: PermissionAnswer): void {
		if (answer === "allowDir" || answer === "allowAlways") {
			// 持久化决策（仅内置权限扩展的请求带 meta）：
			// allowDir → 根加入 workspaces.json（本次与后续均按界内处置）；
			// allowAlways → 模式键记入当前项目的 allowed[]（跨会话生效）
			for (const { gate } of this.registry.list()) {
				const req = gate.getRequest(requestId);
				if (!req) continue;
				// 先放行 agent 再持久化（D3）：持久化失败（如 workspaces.json 损坏拒写）只丢记忆不挂会话，
				// log.error 留痕——fail-open 与 enabled=false 整体放行的既有语义一致
				gate.respond(requestId, answer);
				const entry = this.registry.get(gate.getSessionId());
				if (entry) {
					try {
						const agentDir = getAgentDir();
						if (answer === "allowDir" && req.meta?.suggestDir) {
							addWorkspaceRoot(agentDir, entry.cwd, req.meta.suggestDir);
						} else if (answer === "allowAlways" && req.meta) {
							addAllowedPattern(agentDir, entry.cwd, req.title);
						}
					} catch (err) {
						log.error("权限决策持久化失败（agent 已放行，本次决策不记忆）", requestId, err);
					}
				}
				return;
			}
			return;
		}
		for (const { gate } of this.registry.list()) {
			if (!gate.getRequest(requestId)) continue;
			gate.respond(requestId, answer);
		}
	}

	/** 权限门控配置（enabled 解析保留；UI 已无开关入口，仅手改 permissions.json 可关 = 隐藏逃生舱） */
	getPermissionConfig(): { enabled: boolean } {
		return { enabled: loadPermissionConfig(getAgentDir()).enabled };
	}

	/** 会话权限模式（default 缺省 fail-safe；关 tab 重开后端已归零，renderer 对齐用） */
	getSessionPermissionMode(sessionId: string): PermissionMode {
		return this.registry.get(sessionId)?.modeRef.current ?? "default";
	}

	/** 切换会话权限模式（内存态即时生效，不落盘；会话不存在时抛可读错误） */
	setSessionPermissionMode(sessionId: string, mode: PermissionMode): void {
		const entry = this.registry.get(sessionId);
		if (!entry) throw new Error(`Session not found: ${sessionId}`);
		entry.modeRef.current = mode;
		log.info("permission mode", sessionId, { mode });
	}

	/** 上下文管理模式（二态：evaporation / off；单一 key 派生读，缺省蒸发） */
	getContextManagerConfig(): { mode: ContextManagerMode } {
		return { mode: readContextManagerMode(getAgentDir()) };
	}

	/** 写上下文管理模式（单一写者原子写，写后即效：下一轮 context 钩子见新值）。损坏拒写时上抛 */
	setContextManagerMode(mode: ContextManagerMode): void {
		try {
			writeContextManagerMode(getAgentDir(), mode);
		} catch (err) {
			log.error("settings.json 写入失败（contextManager mode 未保存）", err);
			throw err; // ipcMain.handle，reject 传回 renderer
		}
		log.info("context manager mode", mode);
	}

	/** channel-watch 总开关（设置 UI 用；键在 ~/.pi/agent/settings.json，缺省=开） */
	getChannelWatchConfig(): { enabled: boolean } {
		return { enabled: readChannelWatchEnabled(getAgentDir()) };
	}

	/** 写 channel-watch 开关（下一 session_start 生效：目录 init/watcher/工具注册全部跟随）。损坏拒写时上抛 */
	setChannelWatchEnabled(enabled: boolean): void {
		try {
			writeChannelWatchEnabled(getAgentDir(), enabled);
		} catch (err) {
			log.error("settings.json 写入失败（channel-watch 开关未保存）", err);
			throw err; // ipcMain.handle，reject 传回 renderer
		}
		log.info("channel watch enabled", enabled);
	}

	/** 联网搜索凭据状态（不回传明文 key） */
	getWebSearchStatus(): WebSearchStatus {
		return describeWebSearchStatus(getAgentDir());
	}

	/**
	 * 设置 / 清除 Tavily key（`null` = 清除）。
	 * 注意：工具在**会话创建时**装配，所以改动对已存在的会话不生效，需新会话。
	 */
	setWebSearchKey(apiKey: string | null): void {
		writeWebSearchKey(getAgentDir(), apiKey);
	}

	/** 频道只读视图（一期）：列表与单个频道的消息，不改任何频道状态 */
	listChannels(cwd: string): Promise<ChannelSummary[]> {
		return listChannels(cwd, this.channelSubscriberCounts());
	}

	/** 跨项目聚合：一次拉多个项目的频道，按项目分组返回（无频道的项目不出现） */
	async listAllChannels(cwds: string[]): Promise<ChannelProjectGroup[]> {
		// 订阅按 topic 名登记（不含项目），因此整个列表共用一份计数
		const counts = this.channelSubscriberCounts();
		const out: ChannelProjectGroup[] = [];
		for (const cwd of cwds) {
			const channels = await listChannels(cwd, counts);
			if (channels.length === 0) continue;
			out.push({ cwd, projectName: basename(cwd) || cwd, channels });
		}
		return out;
	}

	/**
	 * topic → 订阅会话数。订阅按 topic 名登记（跨项目同名共享），这里如实按名汇总。
	 * 用途：告诉用户「这个频道有没有会话会响应」——0 表示留言不会触发任何回复。
	 */
	private channelSubscriberCounts(): Map<string, number> {
		const counts = new Map<string, number>();
		for (const sessionId of this.channelSubs.loadedSessionIdsWithSubscriptions()) {
			for (const topic of this.channelSubs.snapshot(sessionId).topics) {
				counts.set(topic, (counts.get(topic) ?? 0) + 1);
			}
		}
		return counts;
	}

	/** 重命名频道（改目录名，留言保留）；已订阅旧名的会话需重新订阅，UI 必须告知 */
	renameChannel(cwd: string, from: string, to: string): Promise<{ ok: boolean; error?: string }> {
		return renameChannel(cwd, from, to);
	}

	/** 删除频道（删整个目录，含 MESSAGES.md 与可能存在的 spec/plan）；topic 名不合法直接拒绝 */
	async deleteChannel(cwd: string, topic: string): Promise<{ ok: boolean; error?: string }> {
		return deleteChannel(cwd, topic);
	}

	getChannelMessages(cwd: string, topic: string): Promise<ChannelMessage[]> {
		return readChannelMessages(cwd, topic);
	}

	/** 新建频道（侧栏「+ 新建频道」）：校验名字 → mkdir → 落空 MESSAGES.md，幂等 */
	createChannel(cwd: string, topic: string): Promise<{ ok: boolean; error?: string }> {
		return createChannel(cwd, topic);
	}

	/** 人类发帖：写入 MESSAGES.md，作者标 human。
	 *  不 markSelfWrite：人类不是「某个会话的 AI 自己写」，所有订阅方都该收到唤醒；
	 *  自写抑制只用于 channel_post 工具，防「自订阅频道自 post 自我唤醒」。 */
	async postChannelMessage(
		cwd: string,
		topic: string,
		message: string,
	): Promise<{ ok: boolean; error?: string }> {
		const text = message.trim();
		if (!isSafeTopic(topic) || text.length === 0) return { ok: false, error: "invalid topic or message" };
		// 已归档 = 频道完结，不再接受新留言
		if (await isChannelClosed(cwd, topic)) {
			return { ok: false, error: "channel archived" };
		}
		await appendPost(cwd, { topic, message: text, sessionId: "human" });
		return { ok: true };
	}

	getCodemodeConfig(): { enabled: boolean; only: boolean } {
		return readCodemodeConfig(getAgentDir());
	}

	async setCodemodeEnabled(enabled: boolean): Promise<void> {
		await writeCodemodeEnabled(getAgentDir(), enabled);
		log.info("codemode enabled", enabled);
	}

	async setCodemodeOnly(only: boolean): Promise<void> {
		await writeCodemodeOnly(getAgentDir(), only);
		log.info("codemode only", only);
	}

	respondTrust(requestId: string, answer: TrustAnswer): void {
		this.trustGate.respond(requestId, answer);
	}

	/** 渲染层重载/新窗口重建后自恢复：重发仍未应答的信任请求（门控状态只在 backend 内存）。 */
	getPendingTrustRequests(): TrustRequest[] {
		return this.trustGate.pendingRequests();
	}

	dispose(): void {
		this.disposed = true;
		this.viewedSubagentId = undefined;
		void this.backgroundSubagents.disposeAll();
		this.runningSubagents.clear();
		this.registry.disposeAll({
			beforeShutdown: (entry) => {
				this.beforeSessionShutdown(entry);
			},
			afterDispose: (entry) => {
				const id = entry.session.sessionId;
				try {
					this.historyGate.cancel(id);
				} catch (error) {
					log.warn("history cancel failed", id, error);
				}
				this.afterSessionDispose(entry);
			},
		});
		this.historyGate.dispose();
		this.eventEmitter.clear();
		this.permissionEmitter.clear();
		this.permissionResolvedEmitter.clear();
		this.trustEmitter.clear();
		this.loginEmitter.clear();
		this.extensionDialogRequestEmitter.clear();
		this.extensionDialogResolvedEmitter.clear();
		this.extensionNotifyEmitter.clear();
		this.extensionEditorTextEmitter.clear();
		this.mcpServersChangedEmitter.clear();
		this.trustGate.dispose();
		this.traces.disposeAll();
		log.info("backend disposed");
	}

	private requireSession(sessionId: string) {
		const entry = this.registry.get(sessionId);
		if (!entry) throw new Error(`Session not found: ${sessionId}`);
		return entry;
	}

	/** 只读会话（subagent 产物检视）写操作统一守卫；可写时返回 entry */
	private requireWritable(sessionId: string) {
		const entry = this.requireSession(sessionId);
		if (entry.readOnly) throw new Error("Session is read-only (subagent transcript)");
		return entry;
	}

	private catalogMeta(meta: SessionMeta): SessionMeta {
		if (meta.active && !meta.readOnly)
			meta = { ...meta, modelDiagnostic: modelDiagnosticMessage(this.modelRuntime?.getError()) };
		return meta;
	}
	private toMetaOrThrow(sessionId: string): SessionMeta {
		const entry = this.registry.get(sessionId);
		if (!entry) throw new Error(`Session not found: ${sessionId}`);
		return this.catalogMeta(this.registry.toMeta(entry));
	}
}

export type { EventForwarder, Model };
