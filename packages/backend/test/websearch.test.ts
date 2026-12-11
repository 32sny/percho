import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mergeSources, searchOne, toSource } from "../src/tools/websearch/client";
import { readWebSearchConfig, WEB_SEARCH_FILE } from "../src/tools/websearch/config";
import { formatSources } from "../src/tools/websearch/tool";

const dirs: string[] = [];
function makeAgentDir(files: Record<string, string> = {}): string {
	const dir = mkdtempSync(join(tmpdir(), "percho-websearch-"));
	dirs.push(dir);
	for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content, "utf8");
	return dir;
}
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("readWebSearchConfig", () => {
	it("读文件里的 key 与 provider", () => {
		const dir = makeAgentDir({
			[WEB_SEARCH_FILE]: JSON.stringify({ provider: "tavily", tavilyApiKey: "tvly-file" }),
		});
		expect(readWebSearchConfig(dir, {})).toEqual({ apiKey: "tvly-file", provider: "tavily" });
	});

	it("缺文件时回落环境变量", () => {
		expect(readWebSearchConfig(makeAgentDir(), { TAVILY_API_KEY: "tvly-env" })).toEqual({
			apiKey: "tvly-env",
			provider: "tavily",
		});
	});

	it("都没有 → null（工具不注册，而不是注册一个必失败的工具）", () => {
		expect(readWebSearchConfig(makeAgentDir(), {})).toBeNull();
	});

	it("provider 不是 tavily → null（别拿别家 key 去打 Tavily）", () => {
		const dir = makeAgentDir({
			[WEB_SEARCH_FILE]: JSON.stringify({ provider: "brave", tavilyApiKey: "tvly-x" }),
		});
		expect(readWebSearchConfig(dir, {})).toBeNull();
	});

	it("文件损坏不抛错，按未配置处理", () => {
		const dir = makeAgentDir({ [WEB_SEARCH_FILE]: "{ not json" });
		expect(readWebSearchConfig(dir, {})).toBeNull();
	});
});

describe("toSource / mergeSources", () => {
	it("丢掉没有 url 的脏结果", () => {
		expect(toSource({ title: "无链接" })).toBeNull();
		expect(toSource({ url: " https://a.test ", title: " A " })).toEqual({
			url: "https://a.test",
			title: "A",
		});
	});

	it("跨查询按 url 去重且保留首次顺序", () => {
		const merged = mergeSources([
			[{ url: "https://a" }, { url: "https://b" }],
			[{ url: "https://b" }, { url: "https://c" }],
		]);
		expect(merged.map((s) => s.url)).toEqual(["https://a", "https://b", "https://c"]);
	});

	it("截到上限", () => {
		const merged = mergeSources([[{ url: "1" }, { url: "2" }, { url: "3" }]], 2);
		expect(merged).toHaveLength(2);
	});
});

describe("searchOne 错误映射", () => {
	const fetchReturning = (status: number, body: string) =>
		vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;

	it("401 说明 key 无效（可读诊断，不是裸状态码）", async () => {
		await expect(searchOne("k", "q", { fetchImpl: fetchReturning(401, "unauthorized") })).rejects.toThrow(
			/key 无效|鉴权失败/,
		);
	});

	it("429 指向额度/限流", async () => {
		await expect(searchOne("k", "q", { fetchImpl: fetchReturning(429, "rate") })).rejects.toThrow(
			/额度|限流/,
		);
	});

	it("成功时解析 results 并丢掉无 url 项", async () => {
		const body = JSON.stringify({
			results: [{ url: "https://a", title: "A", content: "s" }, { title: "脏" }],
		});
		const sources = await searchOne("k", "q", { fetchImpl: fetchReturning(200, body) });
		expect(sources).toEqual([{ url: "https://a", title: "A", snippet: "s" }]);
	});
});

describe("formatSources", () => {
	it("编号 + 标题 + URL + 摘要，并提示用 webfetch 取正文", () => {
		const text = formatSources([{ url: "https://a", title: "标题A", snippet: "摘要A" }], 5);
		expect(text).toContain("[1] 标题A");
		expect(text).toContain("https://a");
		expect(text).toContain("摘要A");
		expect(text).toContain("webfetch");
	});

	it("空结果给出可操作的替代建议", () => {
		expect(formatSources([], 5)).toContain("webfetch");
	});
});
