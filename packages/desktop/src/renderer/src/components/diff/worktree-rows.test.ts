import type { GitFileChange, GitStatusEntry, GitStatusResult } from "@percho/shared";
import { describe, expect, it } from "vitest";
import { buildWorktreeRows, summarizeWorktree } from "./worktree-rows";

function entry(path: string, x = " ", y = "M"): GitStatusEntry {
	return { x, y, path, origPath: null };
}

function status(partial: Partial<GitStatusResult> = {}): GitStatusResult {
	return {
		ok: true,
		repo: "/repo",
		workspace: "/repo",
		branch: "main",
		upstream: null,
		ahead: 0,
		behind: 0,
		gone: false,
		staged: [],
		unstaged: [],
		untracked: [],
		conflicts: [],
		truncated: false,
		...partial,
	};
}

function change(path: string, additions: number | null, deletions: number | null): GitFileChange {
	return { status: "M", score: null, path, origPath: null, additions, deletions, binary: false };
}

describe("buildWorktreeRows", () => {
	it("空状态产出空列表", () => {
		expect(buildWorktreeRows(status(), [])).toEqual([]);
	});

	it("按 冲突 → 未暂存 → 已暂存 → 未跟踪 排序", () => {
		const rows = buildWorktreeRows(
			status({
				staged: [entry("staged.ts", "M", " ")],
				untracked: [entry("new.ts", "?", "?")],
				conflicts: [entry("clash.ts", "U", "U")],
				unstaged: [entry("work.ts")],
			}),
			[],
		);
		expect(rows.map((r) => [r.path, r.group])).toEqual([
			["clash.ts", "conflict"],
			["work.ts", "unstaged"],
			["staged.ts", "staged"],
			["new.ts", "untracked"],
		]);
	});

	it("聚合 numstat 的行数按路径并入；未跟踪文件留空待展开再算", () => {
		const rows = buildWorktreeRows(
			status({ unstaged: [entry("a.ts")], untracked: [entry("b.ts", "?", "?")] }),
			[change("a.ts", 12, 3)],
		);
		expect(rows[0]).toMatchObject({ path: "a.ts", added: 12, removed: 3 });
		expect(rows[1]).toMatchObject({ path: "b.ts", added: null, removed: null });
	});

	it("部分暂存的文件只出现一次（单文件 diff 口径是 HEAD 对工作区）", () => {
		const rows = buildWorktreeRows(
			status({ staged: [entry("src/a.ts", "M", "M")], unstaged: [entry("src/a.ts", "M", "M")] }),
			[],
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.group).toBe("unstaged");
	});

	it("重复路径不会重复计入（同一状态表内的脏数据兜底）", () => {
		const rows = buildWorktreeRows(status({ unstaged: [entry("x.ts"), entry("x.ts")] }), []);
		expect(rows).toHaveLength(1);
	});
});

describe("summarizeWorktree", () => {
	it("汇总文件数与增删，未跟踪单独计数，行数未知按 0 累加", () => {
		const s = status({ unstaged: [entry("a.ts")], untracked: [entry("n.ts", "?", "?")] });
		const rows = buildWorktreeRows(s, [change("a.ts", 4, 1)]);
		expect(summarizeWorktree(s, rows)).toEqual({
			files: 2,
			added: 4,
			removed: 1,
			untracked: 1,
			truncated: false,
		});
	});

	it("truncated 透传（后端每类上限 1000 条时不得假装全量）", () => {
		const s = status({ truncated: true });
		expect(summarizeWorktree(s, buildWorktreeRows(s, [])).truncated).toBe(true);
	});
});
