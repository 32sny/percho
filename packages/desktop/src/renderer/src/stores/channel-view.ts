import type { ChannelMessage, ChannelSummary } from "@percho/shared";
import { create } from "zustand";
import { getPi } from "../api";
import { useProjectsStore } from "./projects";

/**
 * 协作频道视图（对齐上游形态：侧栏分组 + 主区域切换）。
 *
 * 只读：不改任何频道状态，也不参与唤醒。数据来自 backend 解析 MESSAGES.md，
 * 与 `channel-subscriptions`（订阅状态、驱动聊天胶囊）是两条独立来源。
 *
 * 刷新策略：页面级轮询（决策 3）——侧栏分组常驻时每 2s 调一次 `refresh()`。
 * 不走 watcher 事件，因为 watcher 生命周期服务于唤醒机制，为 UI 刷新去动它风险不对等。
 *
 * 一期不接订阅状态：`subscribedTopics` 传空数组，界面因此不显示订阅标记（宁可不说，也不说错）。
 */
type ChannelView = "chat" | "channels";

interface ChannelViewState {
	/** 主区域当前显示聊天还是频道 */
	view: ChannelView;
	/** 频道按项目隔离；跟随侧栏选中项目 */
	cwd: string | null;
	channels: ChannelSummary[];
	/** 当前展开频道的消息；null = 停在列表 */
	messages: ChannelMessage[] | null;
	activeTopic: string | null;
	loading: boolean;
	error: string | null;

	setView: (view: ChannelView) => void;
	/** 项目切换时同步 cwd 并重拉列表 */
	syncProject: (cwd: string | null) => void;
	refresh: () => Promise<void>;
	openTopic: (topic: string) => Promise<void>;
	backToList: () => void;
}

const EMPTY = {
	channels: [] as ChannelSummary[],
	messages: null as ChannelMessage[] | null,
	activeTopic: null as string | null,
	loading: false,
	error: null as string | null,
};

export const useChannelViewStore = create<ChannelViewState>((set, get) => ({
	view: "chat",
	cwd: null,
	...EMPTY,

	setView: (view) => {
		set({ view });
		if (view === "channels") void get().refresh();
	},

	syncProject: (cwd) => {
		if (get().cwd === cwd) return;
		// 换项目 = 旧频道的消息不再有意义，回到列表并重拉
		set({ cwd, ...EMPTY });
		void get().refresh();
	},

	refresh: async () => {
		const { cwd, activeTopic } = get();
		if (!cwd) {
			set({ channels: [] });
			return;
		}
		set({ loading: true });
		try {
			const channels = await getPi().listChannels({ cwd, subscribedTopics: [] });
			// 列表刷新后，若正停在某个频道，顺带刷新它的消息（同一个轮询节拍）
			const messages = activeTopic ? await getPi().getChannelMessages({ cwd, topic: activeTopic }) : null;
			set({ channels, messages, loading: false, error: null });
		} catch (error) {
			set({ loading: false, error: error instanceof Error ? error.message : String(error) });
		}
	},

	openTopic: async (topic) => {
		const { cwd } = get();
		if (!cwd) return;
		set({ view: "channels", activeTopic: topic, messages: [], loading: true });
		try {
			const messages = await getPi().getChannelMessages({ cwd, topic });
			set({ messages, loading: false, error: null });
		} catch (error) {
			set({ loading: false, error: error instanceof Error ? error.message : String(error) });
		}
	},

	backToList: () => set({ activeTopic: null, messages: null }),
}));

/** 侧栏与主区域共用的「当前项目」：跟随 projects store 的选中项 */
export function selectedProjectCwd(): string | null {
	return useProjectsStore.getState().selectedCwd;
}
