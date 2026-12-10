/**
 * 频道只读视图（spec: 频道管理界面一期）。
 *
 * 与 `channel-subscriptions.ts` 的分工：那份是**订阅状态**（backend 唯一事实源，驱动聊天里的胶囊）；
 * 这份是**频道内容视图**（列表与消息），只读、不改任何频道状态。
 *
 * 数据来源是 `<cwd>/.local/agent-work/channel/<topic>/MESSAGES.md` 纯文本：
 * 每条消息以 `## <时间> · <作者>` 开头，正文后跟 `---` 分隔。解析规则集中在
 * `backend/src/tools/channel-watch/view.ts`，renderer 不重复实现。
 */

/** 频道列表项（不含消息正文，只带最后一条的预览） */
export interface ChannelSummary {
	/** 频道主题（`channel/` 下第一段目录名） */
	topic: string;
	/** MESSAGES.md 里的消息条数 */
	messageCount: number;
	/** 最后一条消息的时间串（原样，如 `2026-12-17 11:29:21`）；无消息为 null */
	lastAt: string | null;
	/** 最后一条消息的正文预览（单行、截断）；无消息为 null */
	lastPreview: string | null;
	/** 频道是否已关闭（最后一条消息带 CLOSED 标记） */
	closed: boolean;
	/** 当前有多少个活跃会话订阅了该频道（按 topic 名统计；0 = 留言不会触发任何回复） */
	subscribers: number;
}

/** 按项目分组的频道（跨项目聚合视图：频道按项目隔离，需要标出所属项目） */
export interface ChannelProjectGroup {
	/** 项目根目录（绝对路径） */
	cwd: string;
	/** 项目名（cwd 的最后一段，用于展示） */
	projectName: string;
	/** 该项目下的频道（无频道的项目不出现在结果里） */
	channels: ChannelSummary[];
}

/** 频道内的一条消息 */
export interface ChannelMessage {
	/** 稳定 id：`<topic>#<序号>`（从 0 递增，仅用于列表 key） */
	id: string;
	/** 原始时间串（如 `2026-12-17 11:29:21`） */
	at: string;
	/** 作者：会话 id 前 8 位，或 `human`（人类发帖） */
	author: string;
	/** 该条消息是否带 CLOSED 标记 */
	closed: boolean;
	/** 正文（markdown 原文，未渲染） */
	body: string;
}
