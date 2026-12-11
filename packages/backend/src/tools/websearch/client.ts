/**
 * Tavily Search API 客户端（当前唯一支持的搜索后端）。
 *
 * 端点：`POST https://api.tavily.com/search`，凭据放在请求体（已实测可用；
 * 不放 URL 里，避免 key 进访问日志）。
 *
 * 错误一律转成**可读中文诊断**：模型和用户看到「key 无效」「额度用尽」比看到裸 401 更有用。
 */

const SEARCH_URL = "https://api.tavily.com/search";
/** 单次调用最多查询数（控制耗时与额度） */
export const MAX_QUERIES = 5;
/** 合并后交给模型的来源条数上限 */
export const MAX_RESULTS = 10;
/** 单条查询的等待上限 */
export const TIMEOUT_MS = 20_000;

export interface SearchSource {
	url: string;
	title?: string;
	snippet?: string;
}

export interface TavilyRawResult {
	url?: unknown;
	title?: unknown;
	content?: unknown;
}

/** 把 HTTP 状态与服务端消息翻成可读诊断 */
export function describeTavilyError(status: number, body: string): string {
	const trimmed = body.trim().slice(0, 300);
	if (status === 401 || status === 403)
		return `Tavily 鉴权失败（${status}）：API key 无效或无权限。${trimmed}`;
	if (status === 429) return `Tavily 额度不足或触发限流（429）：请检查套餐积分。${trimmed}`;
	if (status === 400) return `Tavily 拒绝了请求参数（400）：${trimmed}`;
	if (status >= 500) return `Tavily 服务端错误（${status}）：可稍后重试。${trimmed}`;
	return `Tavily 请求失败（${status}）：${trimmed}`;
}

/** 把一条原始结果规整成来源（丢掉没有 url 的脏数据） */
export function toSource(raw: TavilyRawResult): SearchSource | null {
	const url = typeof raw.url === "string" ? raw.url.trim() : "";
	if (!url) return null;
	const title = typeof raw.title === "string" ? raw.title.trim() : "";
	const snippet = typeof raw.content === "string" ? raw.content.trim() : "";
	return { url, ...(title ? { title } : {}), ...(snippet ? { snippet } : {}) };
}

/** 多条查询合并去重（按 url），保留首次出现的顺序，截到上限 */
export function mergeSources(perQuery: SearchSource[][], limit = MAX_RESULTS): SearchSource[] {
	const seen = new Set<string>();
	const out: SearchSource[] = [];
	for (const list of perQuery) {
		for (const source of list) {
			if (seen.has(source.url)) continue;
			seen.add(source.url);
			out.push(source);
			if (out.length >= limit) return out;
		}
	}
	return out;
}

/** 单条查询 */
export async function searchOne(
	apiKey: string,
	query: string,
	opts: { maxResults?: number; fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<SearchSource[]> {
	const doFetch = opts.fetchImpl ?? fetch;
	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	const signal = opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout;
	const response = await doFetch(SEARCH_URL, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			api_key: apiKey,
			query,
			max_results: opts.maxResults ?? 5,
			search_depth: "basic",
		}),
		signal,
	});

	if (!response.ok) {
		const body = await response.text().catch(() => "");
		throw new Error(describeTavilyError(response.status, body));
	}

	const json = (await response.json().catch(() => ({}))) as { results?: unknown };
	const raw = Array.isArray(json.results) ? (json.results as TavilyRawResult[]) : [];
	return raw.map(toSource).filter((s): s is SearchSource => s !== null);
}
