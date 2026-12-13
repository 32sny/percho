/**
 * 去掉开头的 YAML frontmatter。
 * 项目文档一律带 frontmatter，预览里它应该被吃掉，而不是渲染成一堆正文：
 * 截图里那种「开头一条深色横线 + 类型/状态/创建 逐行成段」就是没剥的结果。
 * 只认「首行 --- ... 结束 ---」且块内含 `key:` 的形态，避免把正文开头的分隔线误当 frontmatter。
 */
export function stripFrontmatter(markdown: string): string {
	const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(markdown);
	if (!match) return markdown;
	// 块里必须有 key: value 形态才认（纯横线分隔不算）。
	// 键必须是「非空且不含冒号」——不能限定 ASCII：项目文档的键是中文（类型/状态/创建/更新/适用）。
	if (!/^[ \t]*[^\n:]+:/m.test(match[1] ?? "")) return markdown;
	return markdown.slice(match[0].length);
}
