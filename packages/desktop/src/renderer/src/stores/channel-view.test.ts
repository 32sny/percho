// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

/** 频道视图与目录/会话 store 都经 getPi() 访问主进程；本测试只关心状态联动 */
const piMock = vi.hoisted(() => ({
	listAllChannels: vi.fn().mockResolvedValue([]),
	getChannelMessages: vi.fn().mockResolvedValue([]),
	listAllSessions: vi.fn().mockResolvedValue([]),
}));
vi.mock("../api", () => ({ getPi: () => piMock }));

import { useChannelViewStore } from "./channel-view";
import { useSessionsStore } from "./sessions";

/**
 * 回归：点顶栏胶囊 / 侧栏会话行 / 新会话只改活跃会话，必须把主区从频道视图切回聊天，
 * 否则表现为「点了没反应，得先进频道再按返回会话」。
 */
describe("频道视图跟随会话导航复位", () => {
	beforeEach(() => {
		// 顺序要紧：先落会话（可能触发一次复位），再摆好频道视图作为本用例的起点
		useSessionsStore.setState({ activeSessionId: "A" });
		useChannelViewStore.setState({
			view: "channels",
			active: { cwd: "/proj", topic: "sdk-1.4-upgrade", projectName: "proj" },
		});
	});

	it("切换到另一个会话 → 回到聊天视图，当前频道保留", () => {
		useSessionsStore.setState({ activeSessionId: "B" });
		const state = useChannelViewStore.getState();
		expect(state.view).toBe("chat");
		expect(state.active?.topic).toBe("sdk-1.4-upgrade");
	});

	it("新会话草稿（activeSessionId 置空）也退出频道视图", () => {
		useSessionsStore.setState({ activeSessionId: null });
		expect(useChannelViewStore.getState().view).toBe("chat");
	});

	it("同一个会话重复写入不误判为导航", () => {
		useSessionsStore.setState({ activeSessionId: "A" });
		expect(useChannelViewStore.getState().view).toBe("channels");
	});

	it("已在聊天视图时切换会话无副作用", () => {
		useChannelViewStore.setState({ view: "chat" });
		useSessionsStore.setState({ activeSessionId: "C" });
		expect(useChannelViewStore.getState().view).toBe("chat");
	});
});

describe("Esc 退一级", () => {
	it("有打开的话题：先回频道列表，仍留在频道视图", () => {
		useChannelViewStore.setState({
			view: "channels",
			active: { cwd: "/p", topic: "t", projectName: "p" },
			messages: [],
		});
		expect(useChannelViewStore.getState().escape()).toBe(true);
		const state = useChannelViewStore.getState();
		expect(state.view).toBe("channels");
		expect(state.active).toBeNull();
		expect(state.messages).toBeNull();
	});

	it("已在列表：再按一次回聊天；聊天视图下不消费 Esc", () => {
		useChannelViewStore.setState({ view: "channels", active: null });
		expect(useChannelViewStore.getState().escape()).toBe(true);
		expect(useChannelViewStore.getState().view).toBe("chat");
		expect(useChannelViewStore.getState().escape()).toBe(false);
	});
});
