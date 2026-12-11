import type { SessionMeta } from "@percho/shared";
import { describe, expect, it } from "vitest";
import { moveSelection, searchSessions } from "./session-search";

const session = (id: string, cwd: string, name: string | undefined, modifiedAt = 0): SessionMeta =>
	({
		sessionId: id,
		cwd,
		name,
		modifiedAt,
		createdAt: 0,
		filePath: `/s/${id}.jsonl`,
	}) as unknown as SessionMeta;

const titleOf = (s: SessionMeta) => s.name ?? "";

const list = [
	session("aaaaaaaa-1", "/w/percho", "频道 UI 对齐", 300),
	session("bbbbbbbb-2", "/w/other", "频道重构", 200),
	session("cccccccc-3", "/w/percho", "无关任务", 100),
	session("dddddddd-4", "/w/hidden", "频道 隐藏项目里", 400),
];

describe("searchSessions", () => {
	it("空 query 不返回结果（对话框未输入时显示提示而非全量）", () => {
		expect(searchSessions(list, "   ", { titleOf })).toEqual([]);
	});

	it("标题命中都算 rank 0（前缀与包含同档），同档按最近活动倒序", () => {
		const hits = searchSessions(list, "频道", { titleOf });
		expect(hits.map((h) => h.session.name)).toEqual(["频道 隐藏项目里", "频道 UI 对齐", "频道重构"]);
		expect(hits.every((h) => h.rank === 0)).toBe(true);
	});

	it("标题匹配整体优先于仅路径/id 匹配", () => {
		// 「other」只出现在某个会话的 cwd 里 → rank 2，永远排在标题命中的 rank 0/1 之后
		const withTitle = [...list, session("eeeeeeee-5", "/w/x", "other 相关笔记", 0)];
		const hits = searchSessions(withTitle, "other", { titleOf });
		expect(hits[0]?.session.name).toBe("other 相关笔记");
		expect(hits[0]?.rank).toBe(0);
		expect(hits[1]?.rank).toBe(2);
	});

	it("同档按最近活动倒序", () => {
		const hits = searchSessions(list, "频道", { titleOf });
		expect(hits.map((h) => h.session.modifiedAt)).toEqual([400, 300, 200]);
	});

	it("路径与会话 id 也能命中，但排在有标题匹配之后", () => {
		const byPath = searchSessions(list, "other", { titleOf });
		expect(byPath[0]?.session.name).toBe("频道重构");
		expect(byPath[0]?.rank).toBe(2);

		const byId = searchSessions(list, "cccccccc", { titleOf });
		expect(byId[0]?.session.name).toBe("无关任务");
		expect(byId[0]?.rank).toBe(2);
	});

	it("已移除（隐藏）的项目不参与搜索", () => {
		const hits = searchSessions(list, "频道", { titleOf, hiddenProjects: ["/w/hidden"] });
		expect(hits.map((h) => h.session.name)).toEqual(["频道 UI 对齐", "频道重构"]);
	});

	it("没有匹配时返回空数组", () => {
		expect(searchSessions(list, "zzzz", { titleOf })).toEqual([]);
	});
});

describe("moveSelection", () => {
	it("在范围内循环移动（首页向上到末尾，末尾向下到首页）", () => {
		expect(moveSelection(0, 1, 3)).toBe(1);
		expect(moveSelection(2, 1, 3)).toBe(0);
		expect(moveSelection(0, -1, 3)).toBe(2);
	});

	it("空结果时保持 0，不产生负数索引", () => {
		expect(moveSelection(0, 1, 0)).toBe(0);
		expect(moveSelection(5, -1, 0)).toBe(0);
	});
});
