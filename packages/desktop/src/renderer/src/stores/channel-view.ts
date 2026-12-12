import type { ChannelMessage, ChannelProjectGroup } from "@percho/shared";
import { create } from "zustand";
import { getPi } from "../api";
import { useProjectsStore } from "./projects";
import { useSessionsStore } from "./sessions";

/**
 * 协作频道视图（对齐上游形态：侧栏分组 + 主区域切换）。
 *
 * 只读：不改任何频道状态，也不参与唤醒。数据来自 backend 解析 MESSAGES.md，
 * 与 `channel-subscriptions`（订阅状态、驱动聊天胶囊）是两条独立来源。
 *
 * **跨项目聚合**：频道按项目隔离（`<cwd>/.local/agent-work/channel/`），但用户在侧栏看到的
 * 是所有已知项目的频道（按项目分组）。cwd 列表 = 会话目录里的 cwd ∪ 手动添加的项目。
 *
 * 刷新策略：页面级轮询（决策 3）——频道视图激活时每 2s 调一次 `refresh()`。
 * 不走 watcher 事件，因为 watcher 生命周期服务于唤醒机制，为 UI 刷新去动它风险不对等。
 */
type ChannelView = "chat" | "channels";

/** 频道目录过滤（对齐上游三档：频道 / 已归档 / 全部） */
export type ChannelFilter = "active" | "archived" | "all";

/** 当前打开的频道：带 cwd，因为频道属于具体项目 */
export interface ActiveChannel {
	cwd: string;
	topic: string;
	projectName: string;
}

interface ChannelViewState {
	view: ChannelView;
	filter: ChannelFilter;
	groups: ChannelProjectGroup[];
	messages: ChannelMessage[] | null;
	active: ActiveChannel | null;
	loading: boolean;
	error: string | null;

	setView: (view: ChannelView) => void;
	setFilter: (filter: ChannelFilter) => void;
	refresh: () => Promise<void>;
	openTopic: (cwd: string, topic: string) => Promise<void>;
	backToList: () => void;
	/** Esc 的退一级：有打开的话题 → 回频道列表；在列表 → 回聊天。返回 true = 消费了这次 Esc */
	escape: () => boolean;
}

const EMPTY = {
	groups: [] as ChannelProjectGroup[],
	messages: null as ChannelMessage[] | null,
	active: null as ActiveChannel | null,
	loading: false,
	error: null as string | null,
};

/** 已知项目的 cwd：会话目录里的 cwd + 手动添加的项目，去重 */
function knownProjectCwds(): string[] {
	const { allSessions, addedProjects } = useProjectsStore.getState();
	const cwds = new Set<string>(addedProjects);
	for (const session of allSessions) {
		if (session.cwd) cwds.add(session.cwd);
	}
	return [...cwds];
}

export const useChannelViewStore = create<ChannelViewState>((set, get) => ({
	view: "chat",
	filter: "active",
	...EMPTY,

	setView: (view) => {
		set({ view });
		if (view === "channels") void get().refresh();
	},

	setFilter: (filter) => set({ filter }),

	refresh: async () => {
		const { active } = get();
		const cwds = knownProjectCwds();
		if (cwds.length === 0) {
			set({ groups: [] });
			return;
		}
		set({ loading: true });
		try {
			const groups = await getPi().listAllChannels({ cwds });
			// 列表刷新后，若正停在某个频道，顺带刷新它的消息（同一个轮询节拍）
			const messages = active
				? await getPi().getChannelMessages({ cwd: active.cwd, topic: active.topic })
				: null;
			set({ groups, messages, loading: false, error: null });
		} catch (error) {
			set({ loading: false, error: error instanceof Error ? error.message : String(error) });
		}
	},

	openTopic: async (cwd, topic) => {
		const projectName = cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd;
		set({ view: "channels", active: { cwd, topic, projectName }, messages: [], loading: true });
		try {
			const messages = await getPi().getChannelMessages({ cwd, topic });
			set({ messages, loading: false, error: null });
		} catch (error) {
			set({ loading: false, error: error instanceof Error ? error.message : String(error) });
		}
	},

	backToList: () => set({ active: null, messages: null }),

	escape: () => {
		const state = get();
		if (state.view !== "channels") return false;
		if (state.active) set({ active: null, messages: null });
		else set({ view: "chat" });
		return true;
	},
}));

/**
 * 导航 → 视图复位（bug 修复）：顶栏胶囊、侧栏会话行、左侧轨道、新会话都只改活跃会话，
 * 自己不会退出频道视图 —— 结果是点胶囊「没反应」，必须先进频道再按「返回会话」才回得去。
 * 这里在 `activeSessionId` 真变化时复位到聊天视图；`active`（当前频道）保留，
 * 下次进频道视图还是那个话题。
 */
let lastActiveSessionId = useSessionsStore.getState().activeSessionId;
useSessionsStore.subscribe((state) => {
	if (state.activeSessionId === lastActiveSessionId) return;
	lastActiveSessionId = state.activeSessionId;
	const channel = useChannelViewStore.getState();
	if (channel.view === "channels") channel.setView("chat");
});
