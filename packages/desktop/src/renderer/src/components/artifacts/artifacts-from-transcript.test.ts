import { describe, expect, it } from "vitest";
import { artifactsFromTranscript, type TranscriptMessageLike } from "./artifacts-from-transcript";

function msg(tools: unknown[], timestamp?: number): TranscriptMessageLike {
	return { tools, timestamp };
}

const NOW = 1_700_000_000_000;

describe("artifactsFromTranscript", () => {
	it("空基线：只有 edit 没有 write 时内容为空（窗口外的已知边界，由磁盘口径兜）", () => {
		const result = artifactsFromTranscript(
			[msg([{ name: "edit", args: { path: "a.md", edits: [{ oldText: "x", newText: "y" }] } }], NOW)],
			null,
			NOW,
		);
		expect(result).toHaveLength(1);
		expect(result[0]).toMatchObject({ path: "a.md", content: "", sourceTool: "edit" });
	});

	it("多次 edit 按序叠加（基线来自 write）", () => {
		const result = artifactsFromTranscript(
			[
				msg([{ name: "write", args: { path: "a.md", content: "one\ntwo\n" } }], NOW - 30),
				msg(
					[{ name: "edit", args: { path: "a.md", edits: [{ oldText: "two", newText: "TWO" }] } }],
					NOW - 20,
				),
				msg(
					[{ name: "edit", args: { path: "a.md", edits: [{ oldText: "one", newText: "ONE" }] } }],
					NOW - 10,
				),
			],
			null,
			NOW,
		);
		expect(result[0]?.content).toBe("ONE\nTWO\n");
		expect(result[0]?.sourceTool).toBe("edit");
	});

	it("edit 没有 diff 时沿用 write 的 diff", () => {
		const result = artifactsFromTranscript(
			[
				msg([{ name: "write", args: { path: "a.ts", content: "x" }, diff: "PATCH-FROM-WRITE" }], NOW - 20),
				msg([{ name: "edit", args: { path: "a.ts", edits: [] } }], NOW - 10),
			],
			null,
			NOW,
		);
		expect(result[0]?.diff).toBe("PATCH-FROM-WRITE");
	});

	it("同一路径多次 write 只保留一条，内容为最后一次", () => {
		const result = artifactsFromTranscript(
			[
				msg([{ name: "write", args: { path: "a.md", content: "v1" } }], NOW - 20),
				msg([{ name: "write", args: { path: "a.md", content: "v2" } }], NOW - 10),
			],
			null,
			NOW,
		);
		expect(result).toHaveLength(1);
		expect(result[0]?.content).toBe("v2");
	});

	it("裸 SVG 包一层 HTML；已含 html 的不重复包", () => {
		const bare = artifactsFromTranscript(
			[msg([{ name: "write", args: { path: "i.svg", content: "<svg></svg>" } }], NOW)],
			null,
			NOW,
		);
		expect(bare[0]?.content).toContain("<!DOCTYPE html>");
		expect(bare[0]?.previewable).toBe(true);

		const wrapped = artifactsFromTranscript(
			[msg([{ name: "write", args: { path: "i.svg", content: "<html><body></body></html>" } }], NOW)],
			null,
			NOW,
		);
		expect(wrapped[0]?.content).toBe("<html><body></body></html>");
	});

	it("流式中的实时工具也计入，结果按时间戳倒序", () => {
		const result = artifactsFromTranscript(
			[msg([{ name: "write", args: { path: "old.md", content: "a" } }], NOW - 1000)],
			[{ name: "write", args: { path: "new.md", content: "b" } }],
			NOW,
		);
		expect(result.map((a) => a.path)).toEqual(["new.md", "old.md"]);
	});

	it("没有 path 的工具、非法 args、非对象工具全部忽略，不抛错", () => {
		const result = artifactsFromTranscript(
			[
				msg([
					{ name: "write", args: "不是 JSON" },
					{ name: "write", args: { content: "无路径" } },
					null,
					"字符串工具",
				]),
			],
			null,
			NOW,
		);
		expect(result).toEqual([]);
	});
});
