import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readWorkspaceFile } from "./workspace-files";

let workspace = "";

beforeEach(() => {
	workspace = mkdtempSync(join(tmpdir(), "percho-workspace-"));
});
afterEach(() => {
	rmSync(workspace, { recursive: true, force: true });
});

describe("readWorkspaceFile", () => {
	it("读文本文件：内容与字节数准确", async () => {
		writeFileSync(join(workspace, "a.md"), "# 标题\n正文\n", "utf8");
		const result = await readWorkspaceFile({ cwd: workspace, path: "a.md" });
		expect(result).toEqual({
			ok: true,
			content: "# 标题\n正文\n",
			bytes: Buffer.byteLength("# 标题\n正文\n"),
			truncated: false,
			binary: false,
		});
	});

	it("拒绝越界路径（../ 穿越工作区外）", async () => {
		const result = await readWorkspaceFile({ cwd: workspace, path: "../outside.md" });
		expect(result).toEqual({ ok: false, error: "path is outside the workspace" });
	});

	it("指向目录时明确拒绝，不假装读到内容", async () => {
		mkdirSync(join(workspace, "dir"));
		const result = await readWorkspaceFile({ cwd: workspace, path: "dir" });
		expect(result).toEqual({ ok: false, error: "not a regular file" });
	});

	it("文件不存在时返回失败而不是空内容", async () => {
		const result = await readWorkspaceFile({ cwd: workspace, path: "missing.md" });
		expect(result).toEqual({ ok: false, error: "file not found" });
	});

	it("二进制文件返回空内容 + binary 标记（不显示成空白文本）", async () => {
		writeFileSync(join(workspace, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]));
		const result = await readWorkspaceFile({ cwd: workspace, path: "logo.png" });
		expect(result).toMatchObject({ ok: true, binary: true, content: "" });
	});

	it("超过上限时按上限读并标记 truncated", async () => {
		// 2MB + 1 字节：只能用稀疏/重复填充，避免测试里造大对象
		const chunk = Buffer.alloc(1024 * 1024, 0x61);
		writeFileSync(join(workspace, "big.log"), Buffer.concat([chunk, chunk, Buffer.from("x")]));
		const result = await readWorkspaceFile({ cwd: workspace, path: "big.log" });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.truncated).toBe(true);
		expect(result.bytes).toBe(2 * 1024 * 1024 + 1);
		expect(Buffer.byteLength(result.content)).toBe(2 * 1024 * 1024);
	});
});
