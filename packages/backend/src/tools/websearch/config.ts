import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * 联网搜索的凭据与开关（`<agentDir>/web-search.json`）。
 *
 * 文件形状（与既有手写配置兼容）：
 * ```json
 * { "provider": "tavily", "tavilyApiKey": "tvly-...", "workflow": "none" }
 * ```
 *
 * 解析规则：
 * - 只认 tavily（当前唯一支持的 provider）；其他值视为未配置，避免拿别家 key 去打 Tavily。
 * - 文件里没有 key 时回落到环境变量 `TAVILY_API_KEY`（CI / 临时会话用）。
 * - 都没有 → 返回 null，**不注册工具**（不暴露一个永远失败的搜索工具给模型）。
 */

export interface WebSearchConfig {
	apiKey: string;
	/** 兼容上游既有字段，当前只支持 tavily */
	provider: "tavily";
}

interface RawFile {
	provider?: unknown;
	tavilyApiKey?: unknown;
}

export const WEB_SEARCH_FILE = "web-search.json";

/** 从磁盘 + 环境变量解析出可用配置；不可用返回 null */
export function readWebSearchConfig(
	agentDir: string,
	env: NodeJS.ProcessEnv = process.env,
): WebSearchConfig | null {
	let raw: RawFile = {};
	try {
		raw = JSON.parse(readFileSync(join(agentDir, WEB_SEARCH_FILE), "utf8")) as RawFile;
	} catch {
		// 文件缺失/损坏都按「没配」处理，回落环境变量
	}

	const provider = typeof raw.provider === "string" ? raw.provider.toLowerCase() : "tavily";
	if (provider !== "tavily") return null;

	const fromFile = typeof raw.tavilyApiKey === "string" ? raw.tavilyApiKey.trim() : "";
	const fromEnv = (env.TAVILY_API_KEY ?? "").trim();
	const apiKey = fromFile || fromEnv;
	if (!apiKey) return null;

	return { apiKey, provider: "tavily" };
}

/** 给设置页用的状态（不回传明文 key） */
export interface WebSearchStatus {
	provider: "tavily";
	configured: boolean;
	/** 打码后的 key 前缀，便于用户确认「填的是哪一把」 */
	keyHint: string | null;
}

export function describeWebSearchStatus(
	agentDir: string,
	env: NodeJS.ProcessEnv = process.env,
): WebSearchStatus {
	const cfg = readWebSearchConfig(agentDir, env);
	if (!cfg) return { provider: "tavily", configured: false, keyHint: null };
	const head = cfg.apiKey.slice(0, 8);
	return { provider: "tavily", configured: true, keyHint: `${head}…` };
}

/**
 * 写入 / 清除 Tavily key（`null` = 清除）。
 *
 * 保留文件里其它字段（`workflow` 等），只动 `tavilyApiKey`；清除时删字段而不是写空串，
 * 这样 `readWebSearchConfig` 才会正确回落到环境变量。
 */
export function writeWebSearchKey(agentDir: string, apiKey: string | null): void {
	let raw: Record<string, unknown> = {};
	try {
		raw = JSON.parse(readFileSync(join(agentDir, WEB_SEARCH_FILE), "utf8")) as Record<string, unknown>;
	} catch {
		// 缺失/损坏：重建一份最小配置
	}
	const next = { ...raw, provider: "tavily" } as Record<string, unknown>;
	if (apiKey && apiKey.trim()) next.tavilyApiKey = apiKey.trim();
	else delete next.tavilyApiKey;
	mkdirSync(agentDir, { recursive: true });
	writeFileSync(
		join(agentDir, WEB_SEARCH_FILE),
		`${JSON.stringify(next, null, 2)}
`,
		"utf8",
	);
}
