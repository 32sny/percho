import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { MAX_QUERIES, MAX_RESULTS, mergeSources, type SearchSource, searchOne } from "./client";

/**
 * 内置 `websearch` 工具：多关键词联网检索，返回可引用的来源（标题/URL/摘要）。
 *
 * 与 `webfetch` 的分工：webfetch 抓**已知 URL** 的内容，websearch 解决「不知道去哪找」。
 * 只在配置了 Tavily key 时注册（见 `config.ts`），不把永远失败的搜索工具塞给模型。
 */

const SNIPPET_CHARS = 240;

const parameters = Type.Object({
	queries: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), {
		minItems: 1,
		maxItems: MAX_QUERIES,
		description: `Search queries (1-${MAX_QUERIES}); each is sent separately and results are merged`,
	}),
	maxResults: Type.Optional(
		Type.Integer({ minimum: 1, maximum: MAX_RESULTS, description: `Total sources to return (default 5)` }),
	),
});

/** 把来源渲染成模型可引用、用户可读的文本块 */
export function formatSources(sources: readonly SearchSource[], maxResults: number): string {
	if (sources.length === 0) return "未检索到结果。可以换更具体的关键词，或用 webfetch 直接打开已知页面。";
	const lines: string[] = [];
	sources.slice(0, maxResults).forEach((source, index) => {
		const title = source.title ?? source.url;
		lines.push(`[${index + 1}] ${title}\n${source.url}`);
		if (source.snippet) {
			const snippet = source.snippet.replace(/\s+/g, " ").trim();
			lines.push(snippet.length > SNIPPET_CHARS ? `${snippet.slice(0, SNIPPET_CHARS)}…` : snippet);
		}
		lines.push("");
	});
	lines.push("以上为搜索来源；需要正文时用 webfetch 打开对应 URL。");
	return lines.join("\n").trim();
}

export function makeWebSearchTool(deps: {
	apiKey: string;
	fetchImpl?: typeof fetch;
}): ReturnType<typeof defineTool> {
	return defineTool({
		name: "websearch",
		label: "Web search",
		annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
		description: `Search the web across ${MAX_QUERIES} queries at most and return citable sources (title, URL, snippet). Use when you do not know which page holds the answer; use webfetch once you have a concrete URL. Results are a starting point, not full page content.`,
		promptSnippet: 'websearch({queries: ["..."], maxResults?})',
		parameters,
		execute: async (_id, params, signal) => {
			const limit = params.maxResults ?? 5;
			const perQuery: SearchSource[][] = [];
			const failures: string[] = [];

			for (const query of params.queries) {
				if (signal?.aborted) throw new Error("Web search cancelled");
				try {
					perQuery.push(
						await searchOne(deps.apiKey, query, { maxResults: limit, fetchImpl: deps.fetchImpl, signal }),
					);
				} catch (error) {
					failures.push(`${query}: ${error instanceof Error ? error.message : String(error)}`);
				}
			}

			// 全部失败才算工具失败；部分成功时把失败原因附在结果后面，别让模型以为「没结果=没东西」
			if (perQuery.length === 0 && failures.length > 0) throw new Error(failures.join("\n"));

			const merged = mergeSources(perQuery);
			const body = formatSources(merged, limit);
			return {
				content: [
					{
						type: "text" as const,
						text: failures.length > 0 ? `${body}\n\n部分查询失败：\n${failures.join("\n")}` : body,
					},
				],
				details: { sources: merged, queries: params.queries, failures },
			};
		},
	});
}
