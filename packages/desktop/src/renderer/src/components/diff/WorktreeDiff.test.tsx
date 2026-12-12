// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pi = vi.hoisted(() => ({ gitDiff: vi.fn() }));

vi.mock("../../i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("../../api", () => ({ getPi: () => pi }));

import { WorktreeDiff } from "./WorktreeDiff";
import type { WorktreeRow } from "./worktree-rows";

const rows: WorktreeRow[] = [
	{ path: "src/a.ts", group: "unstaged", added: 3, removed: 1, binary: false },
	{ path: "b.ts", group: "conflict", added: null, removed: null, binary: false },
	{ path: "docs/new.md", group: "untracked", added: null, removed: null, binary: false },
];

let host: HTMLDivElement;
let root: Root;

function render(node: React.ReactElement) {
	act(() => {
		root.render(node);
	});
}

function expand(index: number) {
	const details = host.querySelectorAll("details")[index];
	if (!details) throw new Error(`details #${index} missing`);
	act(() => {
		details.open = true;
		details.dispatchEvent(new Event("toggle"));
	});
}

beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	pi.gitDiff.mockReset();
	pi.gitDiff.mockResolvedValue({
		ok: true,
		repo: "C:/repo",
		base: "HEAD",
		target: null,
		files: [{ status: "M", score: null, path: "src/a.ts", origPath: null, additions: 3, deletions: 1 }],
		patch: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n",
	});
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});
afterEach(async () => {
	await act(() => root.unmount());
	host.remove();
});

describe("WorktreeDiff 接线", () => {
	it("按分组渲染，冲突在未暂存之前，未跟踪归到「新建」组", () => {
		render(
			<WorktreeDiff
				cwd={"C:/repo"}
				rows={rows}
				loading={false}
				notGitRepo={false}
				error={null}
				version={0}
			/>,
		);
		const labels = Array.from(host.querySelectorAll(".diff-tg-title")).map((n) => n.textContent);
		expect(labels).toEqual(["diff.groupConflict", "diff.groupUnstaged", "diff.groupUntracked"]);
		expect(host.querySelectorAll("details")).toHaveLength(3);
	});

	it("只展开的卡才拉 patch（收起的卡不起 git 进程）", async () => {
		render(
			<WorktreeDiff
				cwd={"C:/repo"}
				rows={rows}
				loading={false}
				notGitRepo={false}
				error={null}
				version={0}
			/>,
		);
		await act(async () => {});
		expand(2);
		await act(async () => {});
		const paths = pi.gitDiff.mock.calls.map((call) => (call[0] as { path: string }).path);
		// 手动展开的未跟踪文件按 path 单拉，链路形据与后端契约一致
		expect(pi.gitDiff).toHaveBeenCalledWith({ cwd: "C:/repo", path: "docs/new.md", patch: true, stat: true });
		expect(paths).toContain("docs/new.md");
		// 始终收起的卡不拉（开面板不为每个文件起进程）
		expect(paths).not.toContain("src/a.ts");
		// PatchView 渲染为「行号 + 标记 + 空格 + 内容」
		expect(host.textContent).toContain("+ new");
	});

	it("非 git 目录给出准确说明，不渲染任何卡片", () => {
		render(
			<WorktreeDiff cwd={"C:/plain"} rows={[]} loading={false} notGitRepo={true} error={null} version={0} />,
		);
		expect(host.textContent).toContain("diff.notGitRepo");
		expect(host.querySelectorAll("details")).toHaveLength(0);
		expect(pi.gitDiff).not.toHaveBeenCalled();
	});

	it("加载中与空态可区分（空态不谎称「没有变更」以外的结论）", () => {
		render(
			<WorktreeDiff cwd={"C:/repo"} rows={[]} loading={true} notGitRepo={false} error={null} version={0} />,
		);
		expect(host.textContent).toContain("diff.loading");
		render(
			<WorktreeDiff cwd={"C:/repo"} rows={[]} loading={false} notGitRepo={false} error={null} version={0} />,
		);
		expect(host.textContent).toContain("diff.empty");
	});
});
