import type { ChannelSubscriptionsSnapshot } from "./channel-subscriptions";
import type { ChannelMessage, ChannelProjectGroup, ChannelSummary } from "./channel-view";
import type { ComposerDocument } from "./composer-document";
import type {
	ExtensionDialogRequest,
	ExtensionDialogResolved,
	ExtensionDialogRespond,
	ExtensionEditorTextEvent,
	ExtensionNotifyEvent,
} from "./extension-dialog";
import type {
	GitBlameOptions,
	GitBlameResult,
	GitBranchOptions,
	GitBranchResult,
	GitCommitOptions,
	GitDiffOptions,
	GitDiffResult,
	GitLogOptions,
	GitLogResult,
	GitShowOptions,
	GitShowResult,
	GitStashOptions,
	GitStashResult,
	GitStatusResult,
} from "./git";
import type { LanStatus } from "./lan";
import type { McpConfigListResult, McpMutationResult, McpServersChangedPayload, McpUpsertInput } from "./mcp";
import type {
	ChangePendingMessageRequest,
	ChangePendingMessageResult,
	ControlIdentity,
	ControlResult,
	ControlSnapshot,
	MessageAck,
	MessageSubmitRequest,
	PendingMessageRequest,
	RecoverPendingMessageResult,
	StopMessageControlResult,
} from "./message-control";
import type { CatalogPackageType, CatalogSearchResult, ConfiguredPackageInfo } from "./packages";
import type {
	AppInfo,
	AvailableModel,
	ChannelWatchConfigInfo,
	ContextManagerConfigInfo,
	ContextManagerMode,
	ContextUsageInfo,
	CreateSessionOptions,
	GitBranches,
	HistoryImageRef,
	ImageInput,
	LoadedResources,
	PermissionAnswer,
	PermissionConfigInfo,
	PermissionMode,
	PermissionRequest,
	PermissionResolved,
	PromptAck,
	QueuedMessages,
	QuotaInfo,
	SessionCloseIntent,
	SessionCloseResult,
	SessionEventEnvelope,
	SessionHistoryWindow,
	SessionHoverPreviewRequest,
	SessionHoverPreviewResult,
	SessionMessage,
	SessionMeta,
	SessionNavigationEntry,
	SessionStats,
	SlashCommandInfo,
	TrustAnswer,
	TrustRequest,
	UiState,
} from "./session";
import type {
	CustomProviderInput,
	CustomProviderUpdateInput,
	ListProvidersOptions,
	LoginEventPayload,
	LoginResult,
	ModelPrefs,
	ProviderInfo,
	ProviderModelDiscoveryResult,
	ProviderTestResult,
	SubagentInfo,
} from "./settings";
import type { NotificationSendResult, TaskNotificationClick } from "./task-notifications";
import type { TodoItem } from "./todo";
import type {
	UiPluginInfo,
	UiPluginManifest,
	UiPluginStateChange,
	UiPluginsConfig,
	UiPluginsEventPayload,
} from "./ui-plugins";
import type { UpdateState } from "./update";
import type { UpdateDiagnosticsInfo } from "./update-diagnostics";
import type { ReadWorkspaceFileOptions, ReadWorkspaceFileResult } from "./workspace-files";

/**
 * IPC invoke 通道单一事实源（D5）：key（= PiApi 方法名）→ 通道字符串 + 参数/返回类型。
 *
 * 约定：
 * - 参数统一「单对象」形态（无参通道 args = void）；main→renderer 单向事件通道不在此表
 *   （见下方 SUBSCRIPTION_TABLE，send-only 无 invoke 返回语义）
 * - ch("domain:action")<{...args}, Ret>()：通道字面量只写一次，运行时值仅 { channel }
 * - main 侧经 registerInvokeHandlers(子表, handlers) 注册；preload 对 CHANNEL_TABLE 循环注册
 */

/** 通道定义：channel 字面量 + args/ret（args/ret 仅类型占位，运行时不存在） */
export interface ChannelDef<C extends string = string, A = void, R = unknown> {
	channel: C;
	args: A;
	ret: R;
}

/** 已知 channel 字面量的 args/ret 构造器（第二段显式泛型） */
export type ChannelCtor<C extends string> = <A, R>() => ChannelDef<C, A, R>;

/** ch("domain:action")<Args, Ret>() —— 通道字面量（第一段推断保留）+ args/ret（第二段显式）；运行时值仅 { channel } */
export function ch<const C extends string>(channel: C): ChannelCtor<C> {
	const ctor = () => ({ channel });
	return ctor as ChannelCtor<C>;
}

/** 泛型容器最小约束（args/ret 任意；channel 字面量保留） */
export type AnyChannelDef = ChannelDef<string, any, any>;

/** 会话域：生命周期/提示/导出/fork/撤回 + 模型列表 */
export const SESSION_CHANNELS = {
	/** 建会话（cwd 必选；模型/思考级别可选，缺省用全局默认） */
	createSession: ch("session:create")<{ options: CreateSessionOptions }, SessionMeta>(),
	/** 列当前目录历史会话（排除活跃） */
	listSessions: ch("session:list")<{ cwd?: string }, SessionMeta[]>(),
	/** opencode-go 套餐额度（全局；无 key/无订阅 null） */
	getQuota: ch("session:getQuota")<void, QuotaInfo | null>(),
	/** 设置当前会话模型（返回实际采用的思考档位，同步 SDK；失败 renderer 回滚） */
	setModel: ch("session:setModel")<
		{ sessionId: string; provider: string; modelId: string },
		{ thinkingLevel: string }
	>(),
	/** 跨全部项目目录枚举历史会话（项目管理页用，含活跃） */
	listAllSessions: ch("session:listAll")<void, SessionMeta[]>(),
	openSession: ch("session:open")<{ filePath: string }, SessionMeta>(),
	// closed=false = 后端拒绝（agent 正在跑/等审批，见 PiBackend.closeSession 的 isStreaming 守卫；
	// intent:"gc" 且有频道订阅时也拒绝，见 channel-watch retention；有后台子代理在跑时带
	// reason:"background_subagents"，用户确认后以 stopBackgroundSubagents 重试）；
	// 没有该会话（已关/从未打开）也算 closed=true（幂等「它就是没在跑」）
	closeSession: ch("session:close")<
		{ sessionId: string; intent?: SessionCloseIntent; stopBackgroundSubagents?: boolean },
		SessionCloseResult
	>(),
	/** 删除会话（含磁盘 jsonl 文件，不可恢复） */
	deleteSession: ch("session:delete")<{ sessionId: string; sessionFile?: string }, void>(),
	/** 移动会话到其他项目（文件搬家 + 头部 cwd 改写；返回移动后的 meta） */
	moveSession: ch("session:move")<
		{ sessionId: string; sessionFile?: string; targetCwd: string },
		SessionMeta
	>(),
	/** 会话转可读 Markdown 转录写入临时文件（拖入输入栏胶囊用；返回临时 md 路径） */
	exportSessionTranscript: ch("session:exportTranscript")<
		{ sessionId: string; sessionFile?: string; cwd?: string; name?: string },
		{ path: string }
	>(),
	/** 发送消息；images 为随消息附带的图片（base64） */
	prompt: ch("session:prompt")<
		{ sessionId: string; text: string; images?: ImageInput[]; document?: ComposerDocument },
		PromptAck
	>(),
	/** 托管消息控制：受理回执与最终执行状态分离。 */
	submitMessage: ch("session:submitMessage")<MessageSubmitRequest, ControlResult<MessageAck>>(),
	getMessageControl: ch("session:getMessageControl")<{ sessionId: string }, ControlResult<ControlSnapshot>>(),
	changePendingMessage: ch("session:changePendingMessage")<
		ChangePendingMessageRequest,
		ControlResult<ChangePendingMessageResult>
	>(),
	recoverPendingMessage: ch("session:recoverPendingMessage")<
		PendingMessageRequest,
		ControlResult<RecoverPendingMessageResult>
	>(),
	stopMessageControl: ch("session:stopMessageControl")<
		ControlIdentity,
		ControlResult<StopMessageControlResult>
	>(),
	/** 仅重试当前末端模型失败，不新增用户消息；受理即返回，执行结果走事件流。 */
	retryLastFailedTurn: ch("session:retryLastFailedTurn")<
		{ sessionId: string; ref: { timestamp: number; entryId: string } },
		void
	>(),
	abort: ch("session:abort")<{ sessionId: string }, void>(),
	setThinkingLevel: ch("session:setThinkingLevel")<
		{ sessionId: string; level: string },
		{ thinkingLevel: string }
	>(),
	getSessionMessages: ch("session:getMessages")<{ sessionId: string }, SessionMessage[]>(),
	/** 首屏历史窗口与更早页；cursor 只在当前 backend 会话实例有效。 */
	getSessionHistoryWindow: ch("session:getHistoryWindow")<{ sessionId: string }, SessionHistoryWindow>(),
	getSessionHistoryPage: ch("session:getHistoryPage")<
		{ sessionId: string; cursor: string },
		SessionHistoryWindow
	>(),
	/** 按分页历史引用取回图片字节；跨会话/跨代/未签发 id 返回 null，不读文件路径。 */
	getSessionHistoryImage: ch("session:getHistoryImage")<HistoryImageRef, ImageInput | null>(),
	getSessionNavigation: ch("session:getNavigation")<
		{ sessionId: string; generation: string },
		SessionNavigationEntry[]
	>(),
	/** 只读、有界的当前分支首条用户文本预览，不加载会话实例 */
	getSessionHoverPreview: ch("session:hoverPreview")<SessionHoverPreviewRequest, SessionHoverPreviewResult>(),
	/** 首份完整历史已落到 renderer；解除启动期频道唤醒屏障 */
	markSessionHistoryReady: ch("session:historyReady")<{ sessionId: string }, void>(),
	/** 归档 / 取消归档会话（视图状态，不改会话内容） */
	archiveSession: ch("session:archive")<{ sessionId: string; archived: boolean }, void>(),
	/** 通知后端当前正在检视的子代理会话（仅查看时转发实时事件；空对象表示离开） */
	setViewedSubagent: ch("session:setViewedSubagent")<{ sessionId?: string }, void>(),
	/** 读取会话当前 todo 列表（无则空数组） */
	getTodos: ch("session:getTodos")<{ sessionId: string }, TodoItem[]>(),
	compact: ch("session:compact")<{ sessionId: string; customInstructions?: string }, void>(),
	getStats: ch("session:stats")<{ sessionId: string }, SessionStats>(),
	/** 当前模型上下文使用（无会话或未知时返回 null） */
	getContextUsage: ch("session:getContextUsage")<{ sessionId: string }, ContextUsageInfo | null>(),
	/** 清空运行中排队的消息，返回被清内容（还原草稿用） */
	clearQueue: ch("session:clearQueue")<{ sessionId: string }, QueuedMessages>(),
	getFollowUpMessages: ch("session:getFollowUpMessages")<{ sessionId: string }, string[]>(),
	listSlashCommands: ch("session:listSlashCommands")<{ sessionId: string }, SlashCommandInfo[]>(),
	/** 无会话斜杠命令列表（draft 新会话按 cwd 拉取；信任未决不弹窗，只含用户级资源） */
	listSlashCommandsForCwd: ch("session:listSlashCommandsForCwd")<{ cwd?: string }, SlashCommandInfo[]>(),
	/** 改会话名；历史会话走离线写会话文件，`cwd` 用于精确定位文件（见 PiBackend.setSessionName） */
	setSessionName: ch("session:setName")<{ sessionId: string; name: string; cwd?: string }, void>(),
	exportSession: ch("session:export")<{ sessionId: string; format: "html" | "jsonl" }, string>(),
	/** fork：以 ref 定位分支点新建会话 */
	forkSession: ch("session:fork")<
		{ sessionId: string; ref: { entryId?: string; text?: string } },
		SessionMeta
	>(),
	/** 撤回用户消息（回退到该消息之前，内容放回输入框） */
	recallMessage: ch("session:recall")<
		{ sessionId: string; ref: { entryId?: string; text?: string; timestamp?: number } },
		{ text: string; images: ImageInput[]; document?: ComposerDocument }
	>(),
	/** 读取会话已加载的资源（skills/扩展；设置页展示用） */
	getLoadedResources: ch("session:getLoadedResources")<{ sessionId: string }, LoadedResources>(),
	/**
	 * 有有效频道订阅的**已加载**会话 ID（renderer 内存策略保护用；顺序不构成契约）。
	 * 会话被卸载/关闭后不再返回（backend 快照同步清理）。
	 */
	getChannelSubscriptionSessionIds: ch("session:getChannelSubscriptionSessionIds")<void, string[]>(),
	/**
	 * 单会话的频道订阅快照（spec D1）。与上面的 GC 查询**语义不同**：这里不按 registry 过滤 ——
	 * 扩展可能早于 registry.add 上报，过滤会让「刚打开就有订阅」的会话查到空集（胶囊闪一下才出现）。
	 */
	getChannelSubscriptions: ch("session:getChannelSubscriptions")<
		{ sessionId: string },
		ChannelSubscriptionsSnapshot
	>(),
	/** 可用模型列表（providers × models，含 authed/thinkingLevels/imageInput 元数据） */
	listModels: ch("models:list")<void, AvailableModel[]>(),
	/** @ 补全数据源：项目文件相对路径列表（目录带尾 /） */
	listProjectFiles: ch("project:listFiles")<{ cwd?: string }, string[]>(),
	/** 项目信任前置决策（添加项目/切换 draft cwd 时调用，未决则弹窗） */
	ensureProjectTrust: ch("project:ensureTrust")<{ cwd: string }, boolean>(),
} as const;

/** 社区包域：pi.dev 目录搜索 + 安装/卸载 + 已配置清单 */
export const PACKAGES_CHANNELS = {
	/** 搜索 pi.dev 社区包目录（服务端模糊匹配，50 条/页） */
	searchCatalog: ch("packages:searchCatalog")<
		{ query: string; type?: CatalogPackageType | ""; page?: number },
		CatalogSearchResult
	>(),
	/** 安装社区包（npm:<name>，用户级）；成功后热重载非流式活跃会话 */
	installPackage: ch("packages:install")<{ name: string }, void>(),
	/** 卸载已配置的包（按 source + scope 移除并持久化）；成功后热重载非流式活跃会话 */
	removePackage: ch("packages:remove")<{ source: string; scope: "user" | "project" }, void>(),
	/** 列出 settings.json 已配置的包（「已安装」态匹配用） */
	listConfiguredPackages: ch("packages:listConfigured")<void, ConfiguredPackageInfo[]>(),
} as const;

/** MCP 域：官方内置扩展的 mcp.json 读写与运行态操作 */
export const MCP_CHANNELS = {
	/** 读全局 + 项目级 mcp.json（项目级只在受信项目读，与官方 trust-manager 同款） */
	mcpConfigList: ch("mcp:configList")<{ cwd?: string; instanceId?: string | null }, McpConfigListResult>(),
	/** 新增/编辑一个 server（新建默认写 exposure: "deferred"；新建文件时顶层写 autoEnableCodemode: false） */
	mcpConfigUpsert: ch("mcp:configUpsert")<McpUpsertInput, McpMutationResult>(),
	/** 批量导入 JSON 配置（原子校验并写入全局 mcp.json） */
	mcpConfigImport: ch("mcp:configImport")<{ json: string; cwd?: string }, McpMutationResult>(),
	/** 删除一个 server（按 name + scope） */
	mcpConfigRemove: ch("mcp:configRemove")<
		{ scope: "user" | "project"; cwd?: string; name: string },
		McpMutationResult
	>(),
	/** 对指定运行实例中的单台 server 发起原生重连（/mcp reconnect <name>） */
	mcpReconnect: ch("mcp:reconnect")<{ instanceId: string; name: string }, void>(),
	/** 对指定运行实例中的单台 server 发起 OAuth 登录（/mcp login <name>） */
	mcpLogin: ch("mcp:login")<{ instanceId: string; name: string }, void>(),
} as const;

/** LAN 观察域：本机服务开关与远程控制开关 */
export const LAN_CHANNELS = {
	/** 读取局域网观察服务状态（URL/二维码只在启用并监听后提供） */
	lanGetStatus: ch("lan:getStatus")<void, LanStatus>(),
	/** 启用或停止局域网只读观察服务；启用时轮换访问 token */
	lanSetEnabled: ch("lan:setEnabled")<{ enabled: boolean }, LanStatus>(),
	/** 远程控制二级开关（独立于观察开关；未开观察时允许配置但不生效） */
	lanSetRemoteControl: ch("lan:setRemoteControl")<{ enabled: boolean }, LanStatus>(),
} as const;

/** 扩展对话框域：renderer 应答（请求/结算/通知为 main→renderer 单向事件，在 index.ts 转发） */
export const EXTENSION_DIALOG_CHANNELS = {
	/** 应答扩展对话框（宿主按 requestId 归属路由，未知 id 静默忽略） */
	respondExtensionDialog: ch("extension-dialog:respond")<
		{ requestId: string; answer: ExtensionDialogRespond },
		void
	>(),
} as const;

/** 设置域：provider 设置 + 模型偏好 + 登录流程 + 权限/上下文/频道开关 + 信任应答 */
export const SETTINGS_CHANNELS = {
	getModelDiagnostics: ch("settings:modelDiagnostics")<void, string | null>(),
	/** 列出 provider（默认只走内置目录+本地缓存；forceNetwork 时联网拉最新模型目录，触发点 = 手动刷新 / 进入模型分类自动刷新） */
	listProviders: ch("settings:listProviders")<{ options?: ListProvidersOptions }, ProviderInfo[]>(),
	saveApiKey: ch("settings:saveApiKey")<{ providerId: string; key: string }, void>(),
	removeCredential: ch("settings:removeCredential")<{ providerId: string }, void>(),
	addCustomProvider: ch("settings:addCustomProvider")<{ input: CustomProviderInput }, void>(),
	/** 更新自定义 provider（ID 不可改；apiKey 留空保持不变） */
	updateCustomProvider: ch("settings:updateCustomProvider")<{ input: CustomProviderUpdateInput }, void>(),
	removeCustomProvider: ch("settings:removeCustomProvider")<{ providerId: string }, void>(),
	/** 内置 provider 的可选 baseUrl 覆写（不写 models，共享官方模型列表）；baseUrl 空串 = 清除覆写回官方 */
	setProviderBaseUrl: ch("settings:setProviderBaseUrl")<
		{ providerId: string; baseUrl: string; apiKey?: string },
		void
	>(),
	testProvider: ch("settings:testProvider")<{ providerId: string; modelId?: string }, ProviderTestResult>(),
	/**
	 * 读取自定义 provider 的模型清单（A1）：只发现，不写 models.json；apiKey 留空时用已存凭证。
	 * `requestId` 用于取消：同一表单改地址/失焦时取消旧请求，结果不得覆盖新表单。
	 */
	discoverProviderModels: ch("settings:discoverModels")<
		{ requestId: string; providerId?: string; baseUrl: string; api: string; apiKey?: string },
		ProviderModelDiscoveryResult
	>(),
	cancelProviderModelDiscovery: ch("settings:cancelDiscoverModels")<{ requestId: string }, void>(),
	/** 用户级模型偏好：隐藏模型 + 子代理模型/思考深度覆盖 + 执行器偏好 */
	getModelPrefs: ch("settings:getModelPrefs")<void, ModelPrefs>(),
	/** 设置模型在选择器中的可见性；隐藏不影响已经选中的会话运行 */
	setModelHidden: ch("settings:setModelHidden")<
		{ provider: string; modelId: string; hidden: boolean },
		ModelPrefs
	>(),
	/** 批量设置指定 IDs 的可见性，不改变 provider 默认策略；一次写盘 */
	setModelsHidden: ch("settings:setModelsHidden")<
		{ provider: string; modelIds: string[]; hidden: boolean },
		ModelPrefs
	>(),
	/** 设置全源默认可见性，清空该源具体 ID 隐藏/显示名单 */
	setProviderModelsHidden: ch("settings:setProviderModelsHidden")<
		{ provider: string; hidden: boolean },
		ModelPrefs
	>(),
	/** 为子代理指定 provider/model；null = 继承父会话模型 */
	setSubagentModel: ch("settings:setSubagentModel")<{ agent: string; modelRef: string | null }, ModelPrefs>(),
	/** 为子代理指定思考深度；null = 跟随 agent 定义（无定义时走 SDK 默认链） */
	setSubagentThinking: ch("settings:setSubagentThinking")<
		{ agent: string; level: string | null },
		ModelPrefs
	>(),
	/** 内置 subagent 执行器优先；新会话/恢复会话生效 */
	setSubagentPreferBuiltin: ch("settings:setSubagentPreferBuiltin")<{ enabled: boolean }, ModelPrefs>(),
	/** 只列内置与用户级 subagent（设置是全局配置，不绑定项目） */
	listSubagents: ch("settings:listSubagents")<void, SubagentInfo[]>(),
	/** 启动 provider 交互登录（事件经 onProviderLoginEvent 推送，流程结束 resolve，取消不算错误） */
	startProviderLogin: ch("settings:loginStart")<{ loginId: string; providerId: string }, LoginResult>(),
	/** 取消进行中的登录流程（未知 loginId 静默忽略） */
	cancelProviderLogin: ch("settings:loginCancel")<{ loginId: string }, void>(),
	/** 应答登录过程中的输入/选择提示（promptId 已被外部取消时静默忽略） */
	respondProviderLogin: ch("settings:loginRespond")<
		{ loginId: string; promptId: string; value: string },
		void
	>(),
	/** 权限请求应答（requestId 全局唯一，gate 遍历幂等） */
	respondPermission: ch("permission:respond")<{ requestId: string; answer: PermissionAnswer }, void>(),
	/** 读取权限门控配置（enabled=false = 手改 permissions.json 的隐藏逃生舱态，chip 禁用提示用） */
	getPermissionConfig: ch("permission:getConfig")<void, PermissionConfigInfo>(),
	/** 读取会话权限模式（default 缺省；关 tab 重开后端已归零，renderer 对齐真值用） */
	getPermissionMode: ch("permission:getMode")<{ sessionId: string }, PermissionMode>(),
	/** 设置会话权限模式（内存态即时生效、不落盘、重启归零） */
	setPermissionMode: ch("permission:setMode")<{ sessionId: string; mode: PermissionMode }, void>(),
	/** 读取上下文管理模式（evaporation / off 二态派生） */
	getContextManagerConfig: ch("contextManager:getConfig")<void, ContextManagerConfigInfo>(),
	setContextManagerMode: ch("contextManager:setMode")<{ mode: ContextManagerMode }, void>(),
	/** channel-watch 跨会话频道唤醒开关 */
	/** 联网搜索凭据：读取状态 / 写入或清除 Tavily key（不回传明文） */
	getWebSearchStatus: ch("webSearch:getStatus")<
		void,
		{ provider: "tavily"; configured: boolean; keyHint: string | null }
	>(),
	setWebSearchKey: ch("webSearch:setKey")<{ apiKey: string | null }, void>(),
	getChannelWatchConfig: ch("channelWatch:getConfig")<void, ChannelWatchConfigInfo>(),
	setChannelWatchEnabled: ch("channelWatch:setEnabled")<{ enabled: boolean }, void>(),
	/** 频道只读视图（一期）：列表与单个频道的消息，不改任何频道状态 */
	listChannels: ch("channel:list")<{ cwd: string }, ChannelSummary[]>(),
	/** 跨项目聚合：一次拉多个项目下的频道，按项目分组返回 */
	listAllChannels: ch("channel:listAll")<{ cwds: string[] }, ChannelProjectGroup[]>(),
	/** 新建频道：校验名字后建目录与空 MESSAGES.md（幂等） */
	createChannel: ch("channel:create")<{ cwd: string; topic: string }, { ok: boolean; error?: string }>(),
	/** 重命名频道（改目录名，留言保留；已订阅旧名的会话需重新订阅） */
	renameChannel: ch("channel:rename")<
		{ cwd: string; from: string; to: string },
		{ ok: boolean; error?: string }
	>(),
	/** 删除频道（删整个目录，不可恢复；renderer 必须先确认） */
	deleteChannel: ch("channel:delete")<{ cwd: string; topic: string }, { ok: boolean; error?: string }>(),
	/** 人类发帖：写入 MESSAGES.md（作者标 human），订阅方由 watcher 自然唤醒 */
	postChannelMessage: ch("channel:post")<
		{ cwd: string; topic: string; message: string },
		{ ok: boolean; error?: string }
	>(),
	getChannelMessages: ch("channel:messages")<{ cwd: string; topic: string }, ChannelMessage[]>(),
	/** Code Mode 开关与独占模式配置 */
	getCodemodeConfig: ch("codemode:getConfig")<void, { enabled: boolean; only: boolean }>(),
	setCodemodeEnabled: ch("codemode:setEnabled")<{ enabled: boolean }, void>(),
	setCodemodeOnly: ch("codemode:setOnly")<{ only: boolean }, void>(),
	/** 项目信任请求应答（选项下标） */
	respondTrust: ch("trust:respond")<{ requestId: string; answer: TrustAnswer }, void>(),
	/** 尚未应答的信任请求（渲染层重载/新窗口后自恢复，避免门控 inflight 永久挂起） */
	getPendingTrustRequests: ch("trust:pending")<void, TrustRequest[]>(),
} as const;

/** 应用域：窗口级功能（对话框/背景/更新/tabs/ui-state/git/外链等，多为非透传 handler） */
export const APP_CHANNELS = {
	/** 渲染端就绪信号：就绪前被点的通知先暂存，就绪后再派发（避免点击落在未挂载的导航器上） */
	setTaskNotificationNavigationReady: ch("notifications:navigationReady")<{ ready: boolean }, void>(),
	/** 系统通知语言（中/英）：只影响固定文案，不涉及会话内容 */
	setNotificationLanguage: ch("notifications:language")<{ language: "zh" | "en" }, void>(),
	/** 发一条测试通知：返回是否成功提交给系统（不代表用户看到） */
	testTaskNotification: ch("notifications:test")<void, NotificationSendResult>(),
	/** 弹保存对话框并写文件；用户取消返回 null，成功返回写入路径 */
	saveFileDialog: ch("file:saveDialog")<{ defaultName: string; content: string }, string | null>(),
	/** 目录选择对话框（取消返回 null） */
	pickDirectory: ch("project:pickDirectory")<void, string | null>(),
	getGitBranch: ch("project:getGitBranch")<{ cwd: string }, string | null>(),
	listGitBranches: ch("project:listGitBranches")<{ cwd: string }, GitBranches>(),
	/** 切换分支；返回切换后的当前分支（失败抛错） */
	checkoutBranch: ch("project:checkoutBranch")<{ cwd: string; branch: string }, string>(),
	/** 用系统浏览器打开链接（仅 http(s)，防 file:// 协议滥用） */
	openExternal: ch("app:openExternal")<{ url: string }, void>(),
	/** 解析文件路径为绝对路径（相对/`~`/`file://`/带 `:行:列` 锚点均可；不存在抛错） */
	resolvePath: ch("app:resolvePath")<{ target: string; cwd: string | null }, string>(),
	/** 用系统默认应用打开文件（路径解析同上；打开失败把系统报错抛给渲染端） */
	openPath: ch("app:openPath")<{ target: string; cwd: string | null }, void>(),
	/** 在系统文件管理器中显示该文件（macOS = 访达；路径解析同上） */
	revealPath: ch("app:revealPath")<{ target: string; cwd: string | null }, void>(),
	/** 应用信息（版本/运行时版本/仓库地址，设置关于页用） */
	getAppInfo: ch("app:getInfo")<void, AppInfo>(),
	/** 日常空间工作台目录（懒创建后返回；日常会话的固定 cwd） */
	getDailyDir: ch("app:getDailyDir")<void, string>(),
	/** 读取持久化 UI 状态（上次使用的模型/思考级别/主题/背景；无数据返回 null） */
	loadUiState: ch("uiState:load")<void, UiState | null>(),
	/** 持久化 UI 状态（主进程合并写入 userData/ui-state.json，传补丁即可） */
	saveUiState: ch("uiState:save")<{ state: Partial<UiState> }, void>(),
	/** 弹图选框选背景图并拷贝进 userData/backgrounds/；取消返回 null */
	pickBackgroundImage: ch("background:pick")<void, string | null>(),
	/** 检查更新（纯检查：发现新版只提示不下载） */
	checkForUpdates: ch("update:check")<void, void>(),
	/** 下载更新（已发现新版→下载；未发现→先检查）；仅用户显式点击触发 */
	downloadUpdate: ch("update:download")<void, void>(),
	/** 重启并安装已下载的更新 */
	installUpdate: ch("update:install")<void, void>(),
	/** 上一次安装交接是否已观察到目标版本启动（不推断安装器退出结果） */
	getUpdateDiagnostics: ch("update:diagnostics")<void, UpdateDiagnosticsInfo>(),
	/** 用户选择路径后导出专用更新诊断；取消返回 null，不含会话/认证文件 */
	exportUpdateDiagnostics: ch("update:exportDiagnostics")<void, string | null>(),
	/** 渲染端声明「退出确认由我接管」（App 挂载时置位）——未接管时 main 关窗直接放行 */
	setQuitGuard: ch("app:setQuitGuard")<{ enabled: boolean }, void>(),
	/** 渲染端回执「退出确认窗已上屏」→ main 撤掉兑底计时（超时 = 渲染进程卡死，直接放行退出） */
	quitDialogShown: ch("app:quitDialogShown")<void, void>(),
	/** 用户在退出确认弹窗点了「退出」→ main 置 quitting 后真退 */
	confirmQuit: ch("app:confirmQuit")<void, void>(),
} as const;

/** UI 插件域：配置读写 / 列表 / 构建 / 代码读取 / 目录打开（参数校验在 handler 内） */
export const UI_PLUGINS_CHANNELS = {
	/** 读 UI 插件全局配置（总开关/启用信任表/槽位指派） */
	uiPluginsGetConfig: ch("uiPlugins:getConfig")<void, UiPluginsConfig>(),
	/** 设 UI 插件全局总开关 */
	uiPluginsSetEnabled: ch("uiPlugins:setEnabled")<{ enabled: boolean }, void>(),
	/** 列 UI 插件（含 enabled/trusted/buildError/invalidReason） */
	uiPluginsList: ch("uiPlugins:list")<void, UiPluginInfo[]>(),
	/** 读插件构建产物（name 必须是扫描到的合法插件名，禁路径） */
	uiPluginsReadCode: ch("uiPlugins:readCode")<
		{ name: string },
		{ manifest: UiPluginManifest; code: string } | { error: string }
	>(),
	/** 启用/停用单个插件（启用=信任，同步落盘） */
	uiPluginsSetPluginEnabled: ch("uiPlugins:setPluginEnabled")<{ name: string; enabled: boolean }, void>(),
	/** 槽位指派（pluginName=null 取消指派） */
	uiPluginsAssignSlot: ch("uiPlugins:assignSlot")<{ slot: string; pluginName: string | null }, void>(),
	/** 重新构建插件（构建失败返回错误信息，旧产物保留） */
	uiPluginsRebuild: ch("uiPlugins:rebuild")<{ name: string }, { ok: true } | { ok: false; error: string }>(),
	/** 打开插件目录（不传 name 开根目录；shell.openPath） */
	uiPluginsOpenDir: ch("uiPlugins:openDir")<{ name?: string }, void>(),
	/** 读指定插件最新已接收的整份状态；未启用、未信任时读空。 */
	uiPluginsReadState: ch("uiPlugins:readState")<{ name: string }, Record<string, unknown>>(),
	/** 批量提交小状态修改；成功表示主进程已接收，磁盘写入另行合批。 */
	uiPluginsWriteState: ch("uiPlugins:writeState")<
		{ name: string; changes: UiPluginStateChange[] },
		{ ok: true } | { ok: false; error: string }
	>(),
} as const;

/** Git 域：状态/日志/差异/追溯/分支/提交/储藏 */
export const GIT_CHANNELS = {
	gitStatus: ch("git:status")<{ cwd: string; path?: string }, GitStatusResult>(),
	gitLog: ch("git:log")<GitLogOptions, GitLogResult>(),
	gitShow: ch("git:show")<GitShowOptions, GitShowResult>(),
	gitDiff: ch("git:diff")<GitDiffOptions, GitDiffResult>(),
	gitBlame: ch("git:blame")<GitBlameOptions, GitBlameResult>(),
	gitBranch: ch("git:branch")<GitBranchOptions, GitBranchResult>(),
	gitCommit: ch("git:commit")<
		GitCommitOptions,
		{ ok: boolean; repo: string; sha: string; subject: string; message: string }
	>(),
	gitStash: ch("git:stash")<GitStashOptions, GitStashResult>(),
} as const;

/** 工作区文件域：只读，给产物预览走磁盘优先口径 */
export const WORKSPACE_CHANNELS = {
	readWorkspaceFile: ch("workspace:readFile")<ReadWorkspaceFileOptions, ReadWorkspaceFileResult>(),
} as const;

/** 已表化通道全集（分批迁移，终态 = 全部 invoke 通道） */
export const CHANNEL_TABLE = {
	...SESSION_CHANNELS,
	...SETTINGS_CHANNELS,
	...PACKAGES_CHANNELS,
	...MCP_CHANNELS,
	...APP_CHANNELS,
	...LAN_CHANNELS,
	...EXTENSION_DIALOG_CHANNELS,
	...UI_PLUGINS_CHANNELS,
	...GIT_CHANNELS,
	...WORKSPACE_CHANNELS,
} as const;

export type ChannelTable = typeof CHANNEL_TABLE;

/** invoke API 形状推导（表 key = PiApi 方法名；void 参数 → 零参调用） */
export type InvokeApi<T extends Record<string, AnyChannelDef>> = {
	[K in keyof T]: T[K]["args"] extends void
		? () => Promise<T[K]["ret"]>
		: (args: T[K]["args"]) => Promise<T[K]["ret"]>;
};

/** main 侧 handler 形状（handler 构造点 satisfies 校验 args/ret） */
export type InvokeHandlers<T extends Record<string, AnyChannelDef>> = {
	[K in keyof T]: T[K]["args"] extends void
		? () => T[K]["ret"] | Promise<T[K]["ret"]>
		: (args: T[K]["args"]) => T[K]["ret"] | Promise<T[K]["ret"]>;
};

/** 表 → 通道字符串映射（值维度） */
function channelsFromTable<T extends Record<string, AnyChannelDef>>(
	table: T,
): { [K in keyof T]: T[K]["channel"] } {
	return Object.fromEntries(Object.entries(table).map(([key, def]) => [key, def.channel])) as {
		[K in keyof T]: T[K]["channel"];
	};
}

/** Payload is a type-only slot like invoke args/ret; void requires an explicit runtime marker. */
function subscription<P>() {
	return <const A extends string, const C extends string>(
		alias: A,
		channel: C,
		...noPayload: [P] extends [ReturnType<() => void>] ? [true] : []
	) =>
		({ alias, channel, noPayload: noPayload[0] ?? false }) as {
			alias: A;
			channel: C;
			payload: P;
			noPayload: boolean;
		};
}

/** Sole subscription definition: API key + explicit legacy alias + channel + payload type. */
export const SUBSCRIPTION_TABLE = {
	onTaskNotificationClick: subscription<TaskNotificationClick>()(
		"TaskNotificationClick",
		"notifications:clicked",
	),
	onProviderLoginEvent: subscription<LoginEventPayload>()("SettingsLoginEvent", "settings:loginEvent"),
	onMcpServersChanged: subscription<McpServersChangedPayload>()("McpServersChanged", "mcp:serversChanged"),
	onChannelSubscriptionsChanged: subscription<ChannelSubscriptionsSnapshot>()(
		"ChannelSubscriptionsChanged",
		"channel:subscriptionsChanged",
	),
	onUiPluginsEvent: subscription<UiPluginsEventPayload>()("UiPluginsEvent", "uiPlugins:event"),
	onQuitRequested: subscription<void>()("QuitRequested", "app:quit-requested", true),
	onUpdateEvent: subscription<UpdateState>()("UpdateEvent", "update:event"),
	onEvent: subscription<SessionEventEnvelope>()("Event", "pi:event"),
	onPermissionRequest: subscription<PermissionRequest>()("PermissionRequest", "pi:permission-request"),
	onPermissionResolved: subscription<PermissionResolved>()("PermissionResolved", "pi:permission-resolved"),
	onTrustRequest: subscription<TrustRequest>()("TrustRequest", "pi:trust-request"),
	onExtensionDialogRequest: subscription<ExtensionDialogRequest>()(
		"ExtensionDialogRequest",
		"pi:extension-dialog-request",
	),
	onExtensionDialogResolved: subscription<ExtensionDialogResolved>()(
		"ExtensionDialogResolved",
		"pi:extension-dialog-resolved",
	),
	onExtensionNotify: subscription<ExtensionNotifyEvent>()("ExtensionNotify", "pi:extension-notify"),
	onExtensionEditorText: subscription<ExtensionEditorTextEvent>()(
		"ExtensionEditorText",
		"pi:extension-editor-text",
	),
} as const;

export type SubscriptionApi<T extends Record<string, { payload: unknown }>> = {
	[K in keyof T]: (
		cb: T[K]["payload"] extends void ? () => void : (payload: T[K]["payload"]) => void,
	) => () => void;
};
export type SubscriptionChannel = (typeof SUBSCRIPTION_TABLE)[keyof typeof SUBSCRIPTION_TABLE]["channel"];
export type SubscriptionPayload<C extends SubscriptionChannel> = {
	[K in keyof typeof SUBSCRIPTION_TABLE as (typeof SUBSCRIPTION_TABLE)[K]["channel"]]: (typeof SUBSCRIPTION_TABLE)[K]["payload"];
}[C];

const EVENT_CHANNELS = Object.fromEntries(
	Object.values(SUBSCRIPTION_TABLE).map((def) => [def.alias, def.channel]),
) as {
	[K in keyof typeof SUBSCRIPTION_TABLE as (typeof SUBSCRIPTION_TABLE)[K]["alias"]]: (typeof SUBSCRIPTION_TABLE)[K]["channel"];
};

/** 全通道字符串常量：main→renderer 事件通道 + 表化 invoke（key = PiApi 方法名） */
export const IpcChannels = Object.freeze({
	...EVENT_CHANNELS,
	...channelsFromTable(CHANNEL_TABLE),
});
