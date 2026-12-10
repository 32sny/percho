import type { ChannelMessage, ChannelProjectGroup } from "@percho/shared";
import { create } from "zustand";
import { getPi } from "../api";
import { useProjectsStore } from "./projects";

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

/** 频道列表过滤（对齐上游 active / archived / all 三档） */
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
}));
