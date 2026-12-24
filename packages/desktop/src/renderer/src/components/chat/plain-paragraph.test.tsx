import MarkdownRender from "markstream-react/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { markdownParseOptions } from "./markdown-parse-options";
import { plainParagraphNodes } from "./plain-paragraph";

const large = "Synthetic output. ".repeat(6000);
const markup = (text: string, optimized: boolean) =>
	renderToStaticMarkup(
		createElement(MarkdownRender, {
			content: text,
			nodes: optimized ? plainParagraphNodes(text) : undefined,
			final: true,
			fade: false,
			deferNodesUntilVisible: false,
			parseOptions: markdownParseOptions,
		}),
	);

describe("超长已定稿纯文本段落", () => {
	it.each([
		large,
		"你好，世界！这是完整正文。保留原有标点、字母与数字123。 ".repeat(5000),
		"Café 42, κόσμος и текст.  ".repeat(5000),
	])("与常规解析器产出完全一致的标记与文本", (text) => {
		const nodes = plainParagraphNodes(text);
		expect(nodes).toHaveLength(1);
		expect(nodes?.[0]?.raw).toBe(text.trimEnd());
		expect(markup(text, true)).toBe(markup(text, false));
	});

	it("超长单段按句分组后仍保持单段落与完整文本", () => {
		const text = "Synthetic output. ".repeat(262144);
		expect(plainParagraphNodes(text)?.[0]?.raw).toHaveLength(text.length - 1);
		const html = markup(text, true);
		expect(html.replace(/<[^>]*>/g, "")).toBe(text.trimEnd());
		expect(html.match(/class="paragraph-node/g)).toHaveLength(1);
	});

	it("短文本与流式生命周期保持常规解析器", () => {
		expect(plainParagraphNodes("ordinary text")).toBeUndefined();
		expect(plainParagraphNodes(large, { streaming: true })).toBeUndefined();
		expect(plainParagraphNodes(large, { smoothStreaming: true })).toBeUndefined();
	});

	it.each([
		"**bold**",
		"`code`",
		"[link](https://example.com)",
		"www.example.com",
		"foo.com",
		"<b>html</b>",
		"&amp;",
		"$x$",
		"snake_case",
		"...",
		",,",
		"????",
		"\nnext paragraph",
		"\t",
		"\u2028",
		"\\escaped",
		"a@b.com",
	])("语法或排版不确定时回退常规解析器：%s", (suffix) => {
		expect(plainParagraphNodes(large + suffix)).toBeUndefined();
	});

	it("不重新解释缩进、列表或非段落块", () => {
		for (const prefix of ["    ", "1. ", "# ", "> ", "- ", "```\n", "<div>"])
			expect(plainParagraphNodes(prefix + large)).toBeUndefined();
	});
});
