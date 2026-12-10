import type { ChannelMessage, ChannelSummary } from "@percho/shared";
import { create } from "zustand";
import { getPi } from "../api";
import { useProjectsStore } from "./projects";

/**
 * 频道只读视图（spec: 频道管理界面一期）。
 *
 * 只读：不改任何频道状态，也不参与唤醒。数据来自 backend 解析 MESSAGES.md，
 * 与 `channel-subscriptions`（订阅状态、驱动聊天胶囊）是两条独立来源。
 *
 * 刷新策略：页面级轮询（决策 3）——Dialog 打开时由组件每 2s 调一次 `refresh()`，
 * 关闭即停。不走 watcher 事件，因为 watcher 的生命周期服务于唤醒机制，为 UI 刷新去动它风险不对等。
 *
 * 一期不接订阅状态：`subscribedTopics` 传空数组，界面因此不显示订阅标记（宁可不说，也不说错）。
 */
interface ChannelViewState {
	open: boolean;
	cwd: string | null;
	channels: ChannelSummary[];
	/** 当前展开频道的消息；null = 停在列表视图 */
	messages: ChannelMessage[] | null;
	activeTopic: string | null;
	loading: boolean;
	error: string | null;

	setOpen: (open: boolean) => void;
	refresh: () => Promise<void>;
	openTopic: (topic: string) => Promise<void>;
	backToList: () => void;
}

const EMPTY: Pick<ChannelViewState, "channels" | "messages" | "activeTopic" | "loading" | "error"> = {
	channels: [],
	messages: null,
	activeTopic: null,
	loading: false,
	error: null,
};

export const useChannelViewStore = create<ChannelViewState>((set, get) => ({
	open: false,
	cwd: null,
	...EMPTY,

	setOpen: (open) => {
		if (!open) {
			set({ open: false, ...EMPTY });
			return;
		}
		// 打开时以当前选中项目为频道根；项目切换不影响已打开的对话框，下次打开重新取
		const cwd = useProjectsStore.getState().selectedCwd;
		set({ open: true, cwd, ...EMPTY });
		void get().refresh();
	},

	refresh: async () => {
		const { cwd, activeTopic } = get();
		if (!cwd) return;
		set({ loading: true });
		try {
			const channels = await getPi().listChannels({ cwd, subscribedTopics: [] });
			// 列表刷新后，若正停在某个频道，顺带刷新它的消息（轮询同一个节拍）
			const messages = activeTopic ? await getPi().getChannelMessages({ cwd, topic: activeTopic }) : null;
			set({ channels, messages, loading: false, error: null });
		} catch (error) {
			set({ loading: false, error: error instanceof Error ? error.message : String(error) });
		}
	},

	openTopic: async (topic) => {
		const { cwd } = get();
		if (!cwd) return;
		set({ activeTopic: topic, messages: [], loading: true });
		try {
			const messages = await getPi().getChannelMessages({ cwd, topic });
			set({ messages, loading: false, error: null });
		} catch (error) {
			set({ loading: false, error: error instanceof Error ? error.message : String(error) });
		}
	},

	backToList: () => set({ activeTopic: null, messages: null }),
}));
