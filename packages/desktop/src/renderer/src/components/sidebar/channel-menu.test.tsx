import type { ChannelProjectGroup, ChannelSummary } from "@percho/shared";
import { describe, expect, it, vi } from "vitest";
import { channelMenuItems, flattenChannels, projectNameOf } from "./channel-menu";

const channel = (topic: string, over: Partial<ChannelSummary> = {}): ChannelSummary => ({
	topic,
	messageCount: 1,
	lastAt: "2026-12-10 10:00:00",
	lastPreview: "预览",
	closed: false,
	subscribers: 0,
	...over,
});

const group = (cwd: string, channels: ChannelSummary[]): ChannelProjectGroup => ({
	cwd,
	projectName: projectNameOf(cwd),
	channels,
});

describe("flattenChannels", () => {
	const groups = [
		group("/w/percho", [channel("live-1"), channel("done-1", { closed: true })]),
		group("/w/other", [channel("live-2")]),
	];

	it("active 只留未关闭的，跨项目连续排列", () => {
		expect(flattenChannels(groups, "active").map((e) => e.channel.topic)).toEqual(["live-1", "live-2"]);
	});

	it("archived 只留已关闭的", () => {
		expect(flattenChannels(groups, "archived").map((e) => e.channel.topic)).toEqual(["done-1"]);
	});

	it("all 保留全部并维持原顺序", () => {
		expect(flattenChannels(groups, "all").map((e) => e.channel.topic)).toEqual([
			"live-1",
			"done-1",
			"live-2",
		]);
	});

	it("条目带上所属项目，供副标题显示", () => {
		expect(flattenChannels(groups, "all")[2]).toMatchObject({ cwd: "/w/other", projectName: "other" });
	});

	it("空分组不产生条目（分页按整条序列计算，不会被空项目扰乱）", () => {
		expect(flattenChannels([group("/w/empty", [])], "all")).toEqual([]);
	});
});

describe("projectNameOf", () => {
	it("取路径最后一段，兼容正反斜杠", () => {
		expect(projectNameOf("/w/percho")).toBe("percho");
		expect(projectNameOf("C:\\w\\percho")).toBe("percho");
		expect(projectNameOf("/w/percho/")).toBe("percho");
	});

	it("没有可分段时原样返回", () => {
		expect(projectNameOf("/")).toBe("/");
	});
});

describe("channelMenuItems", () => {
	const t = (key: string) => key;
	const ops = { onRename: vi.fn(), onCopyPath: vi.fn(), onDelete: vi.fn() };

	it("三项顺序：重命名 / 复制路径 / 删除频道", () => {
		expect(channelMenuItems(t, ops).map((i) => i.key)).toEqual(["rename", "copy-path", "delete"]);
	});

	it("每一项都带图标（docs/ui.md：菜单禁止裸文字列表，漏图标会让行高比会话菜单矮一截）", () => {
		for (const item of channelMenuItems(t, ops)) {
			expect(item.icon, `${item.key} 缺少图标`).toBeTruthy();
		}
	});

	it("删除是危险项且带前置分隔线", () => {
		const del = channelMenuItems(t, ops).find((i) => i.key === "delete");
		expect(del).toMatchObject({ danger: true, separatorBefore: true });
	});

	it("点击各自回调对应操作，互不串线", () => {
		const onChange = { onRename: vi.fn(), onCopyPath: vi.fn(), onDelete: vi.fn() };
		for (const item of channelMenuItems(t, onChange)) item.onSelect?.();
		expect(onChange.onRename).toHaveBeenCalledTimes(1);
		expect(onChange.onCopyPath).toHaveBeenCalledTimes(1);
		expect(onChange.onDelete).toHaveBeenCalledTimes(1);
	});
});
