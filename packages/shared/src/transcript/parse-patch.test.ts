import { describe, expect, it } from "vitest";
import { parsePatch, patchStat, patchTruncation } from "./parse-patch";

/**
 * 回归点：hunk 内以 `--` / `++` 开头的**增删行**不能被当成文件头丢掉。
 * （旧实现无条件跳过 `--- `/`+++ ` 行，导致这类内容被吞，统计也随之偏小。）
 */
describe("parsePatch", () => {
	it("保留 hunk 内以 ++/-- 开头的增删行", () => {
		const patch = [
			"--- a/file.ts",
			"+++ b/file.ts",
			"@@ -1,3 +1,3 @@",
			" keep",
			"--- 这让原来的注释行被删掉",
			"+++ 这让新的一行以两个加号开头",
		].join("\n");

		const hunks = parsePatch(patch);
		expect(hunks).toHaveLength(1);
		const texts = hunks[0]?.lines.map((l) => `${l.kind}:${l.text}`);
		// 前两行是文件头，被跳过；hunk 内的 --/++ 内容必须保留
		expect(texts).toEqual(["ctx:keep", "del:-- 这让原来的注释行被删掉", "add:++ 这让新的一行以两个加号开头"]);
	});

	it("多个 hunk 各自归位", () => {
		const patch = ["@@ -1,1 +1,1 @@", "-old", "+new", "@@ -10,1 +10,1 @@", "-old2", "+new2"].join("\n");
		const hunks = parsePatch(patch);
		expect(hunks.map((h) => h.oldStart)).toEqual([1, 10]);
		expect(hunks[1]?.lines.map((l) => l.kind)).toEqual(["del", "add"]);
	});

	it("空输入与非字符串不抛错", () => {
		expect(parsePatch("")).toEqual([]);
		expect(parsePatch(undefined as unknown as string)).toEqual([]);
	});

	it("后端截断标记不当 ctx 行（否则凭空多一个假行号）", () => {
		const patch = [
			"--- a/big.ts",
			"+++ b/big.ts",
			"@@ -1,2 +1,2 @@",
			" keep",
			"+added",
			"… [truncated 4096 characters]",
		].join("\n");
		const hunks = parsePatch(patch);
		expect(hunks[0]?.lines.map((l) => l.kind)).toEqual(["ctx", "add"]);
		expect(patchTruncation(patch)).toBe(4096);
	});
});

describe("patchTruncation", () => {
	it("未截断返回 null", () => {
		expect(patchTruncation("@@ -1 +1 @@\n-a\n+b")).toBeNull();
	});

	it("识别后端追加的字符数", () => {
		expect(patchTruncation("x\n… [truncated 120 characters]")).toBe(120);
	});
});

describe("patchStat", () => {
	it("只统计 hunk 内的增删，不含文件头", () => {
		const patch = ["--- a/x", "+++ b/x", "@@ -1,2 +1,2 @@", "-a", "-b", "+c", "+d", "+e"].join("\n");
		expect(patchStat(patch)).toEqual({ added: 3, removed: 2 });
	});

	it("与 parsePatch 同源：以 ++/-- 开头的增删行计入统计", () => {
		const patch = ["@@ -1,1 +1,2 @@", "--- 被删的注释", "+++ 新增的两加号行"].join("\n");
		expect(patchStat(patch)).toEqual({ added: 1, removed: 1 });
	});

	it("空补丁返回 0/0", () => {
		expect(patchStat("")).toEqual({ added: 0, removed: 0 });
	});
});
