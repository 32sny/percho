import { describe, expect, it } from "vitest";
import { stripFrontmatter } from "./preview-markdown";

describe("stripFrontmatter", () => {
	it("剥掉项目文档的标准 frontmatter", () => {
		const md = ["---", "类型: 实施方案", "状态: 有效", "---", "", "# 标题", "正文"].join("\n");
		expect(stripFrontmatter(md)).toBe("\n# 标题\n正文");
	});

	it("兼容 CRLF 与 BOM", () => {
		const md = "\uFEFF---\r\n类型: 实施方案\r\n---\r\n# 标题";
		expect(stripFrontmatter(md)).toBe("# 标题");
	});

	it("没有 frontmatter 时原样返回", () => {
		const md = "# 标题\n\n---\n\n正文";
		expect(stripFrontmatter(md)).toBe(md);
	});

	it("正文开头的纯分隔线不误删（块内没有 key: 形态）", () => {
		const md = "---\n\n这是一段正文\n\n---\n\n结尾";
		expect(stripFrontmatter(md)).toBe(md);
	});

	it("只有开头的 --- 没有结束线时不处理", () => {
		const md = "---\n类型: 实施方案\n\n正文";
		expect(stripFrontmatter(md)).toBe(md);
	});
});
