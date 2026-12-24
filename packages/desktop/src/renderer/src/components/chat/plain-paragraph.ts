import type { NodeRendererProps } from "markstream-react";

// 超长的单个行内上下文会让 Chromium 一次序列化数万个行盒。
// 按句分组（保持每句完整，不留过小的尾组）。
function proseParts(content: string) {
	const size = 32 * 1024;
	if (content.length < 1024 * 1024 || content.includes("  ")) return [content];
	const parts: string[] = [];
	const boundary = /[.!?] |[。！？] ?/gu;
	let start = 0;
	while (start + 2 * size < content.length) {
		boundary.lastIndex = start + size;
		if (!boundary.test(content) || boundary.lastIndex > content.length - size) break;
		parts.push(content.slice(start, boundary.lastIndex));
		start = boundary.lastIndex;
	}
	parts.push(content.slice(start));
	return parts;
}

/** 仅处理已定稿、无歧义的单段落纯文本；沿用库的 DOM 结构与排版样式。 */
export function plainParagraphNodes(
	text: string,
	{ streaming = false, smoothStreaming = false }: { streaming?: boolean; smoothStreaming?: boolean } = {},
): NodeRendererProps["nodes"] {
	if (streaming || smoothStreaming || text.length < 64 * 1024) return undefined;
	// 不允许块前缀、链接、转义、标记或解析依赖上下文的空白字符。
	// 支持 Unicode 正文，但拿不准的字符一律走常规解析器。
	if (!/^\p{L}/u.test(text) || !/^[\p{L}\p{N} ,.!?，。！？、；：“”‘’（）]+$/u.test(text)) return undefined;
	// markdown-it 的 linkifier/typographer 会改动域名、省略号与重复标点。
	if (/\.(?! |$)|,,|[!?]{2}/u.test(text)) return undefined;
	const content = text.trimEnd();
	const paragraph = {
		type: "paragraph",
		raw: content,
		children: proseParts(content).map((part) => ({ type: "text", content: part, raw: part, center: false })),
	};
	return [paragraph];
}
