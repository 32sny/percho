import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getGitDiff } from "./git";

/**
 * 真实 git 仓库集成测试：未跟踪文件的工作区 diff 走 `--no-index` 伪 patch。
 * 这条路径的关键契约是「有差异时 exit=1 不算失败」——纯函数测试盖不到，只能起真仓库。
 */
function git(cwd: string, args: string[]): string {
	return execFileSync("git", args, {
		cwd,
		stdio: "pipe",
		encoding: "utf8",
		env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat" },
	});
}

describe("getGitDiff 工作区形态（真实仓库）", () => {
	let repo = "";

	beforeEach(() => {
		repo = mkdtempSync(join(tmpdir(), "percho-git-worktree-"));
		git(repo, ["init", "-q", "."]);
		git(repo, ["config", "user.email", "test@example.com"]);
		git(repo, ["config", "user.name", "test"]);
		git(repo, ["config", "core.autocrlf", "false"]);
		writeFileSync(join(repo, "tracked.txt"), "one\ntwo\n", "utf8");
		git(repo, ["add", "tracked.txt"]);
		git(repo, ["commit", "-q", "-m", "init"]);
	});

	afterEach(() => {
		rmSync(repo, { recursive: true, force: true });
	});

	it("未跟踪文件产出『新文件』伪 patch 与行数（head 未被跟踪也成立）", async () => {
		writeFileSync(join(repo, "brand-new.ts"), "line1\nline2\n", "utf8");
		const diff = await getGitDiff({ cwd: repo, path: "brand-new.ts", patch: true, stat: true });
		expect(diff.ok).toBe(true);
		expect(diff.patch).toContain("+++ b/brand-new.ts");
		expect(diff.patch).toContain("+line1");
		expect(diff.files).toHaveLength(1);
		const file = diff.files[0];
		expect(file?.status).toBe("A");
		expect(file?.path).toBe("brand-new.ts");
		expect(file?.additions).toBe(2);
		expect(file?.deletions).toBe(0);
	});

	it("已跟踪文件的修改仍走普通 diff（未跟踪分支不得误伤）", async () => {
		writeFileSync(join(repo, "tracked.txt"), "one\ntwo\nthree\n", "utf8");
		const diff = await getGitDiff({ cwd: repo, path: "tracked.txt", patch: true, stat: true });
		expect(diff.patch).toContain("+++ b/tracked.txt");
		expect(diff.patch).toContain("+three");
		expect(diff.files[0]?.status).toBe("M");
		expect(diff.files[0]?.additions).toBe(1);
	});

	it("聚合工作区 diff 不注入未跟踪文件（git 语义，单文件按需取）", async () => {
		writeFileSync(join(repo, "tracked.txt"), "one\ntwo\nthree\n", "utf8");
		writeFileSync(join(repo, "brand-new.ts"), "line1\n", "utf8");
		const diff = await getGitDiff({ cwd: repo, patch: true, stat: true });
		expect(diff.patch).toContain("tracked.txt");
		expect(diff.patch).not.toContain("brand-new.ts");
		expect(diff.files.map((f) => f.path)).toEqual(["tracked.txt"]);
	});

	it("不存在的路径不抛错（返回空 patch）", async () => {
		const diff = await getGitDiff({ cwd: repo, path: "nope/missing.txt", patch: true, stat: true });
		expect(diff.ok).toBe(true);
		expect(diff.patch ?? "").toBe("");
		expect(diff.files).toEqual([]);
	});

	it("超大 diff 追加截断标记（界面靠它提示，不能静默截断）", async () => {
		const lines = Array.from({ length: 6000 }, (_, i) => `line-${i}-original-content`).join("\n");
		writeFileSync(join(repo, "big.txt"), `${lines}\n`, "utf8");
		git(repo, ["add", "big.txt"]);
		git(repo, ["commit", "-q", "-m", "big"]);
		// 全量改写：patch 远超 MAX_PATCH_CHARS(120k)
		writeFileSync(join(repo, "big.txt"), `${lines.replaceAll("original", "rewritten")}\n`, "utf8");

		const diff = await getGitDiff({ cwd: repo, path: "big.txt", patch: true, stat: true });
		expect(diff.patch).toContain("[truncated");
		expect((diff.patch ?? "").length).toBeLessThanOrEqual(120_000 + 64);
	});
});
