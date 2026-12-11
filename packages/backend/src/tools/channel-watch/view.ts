/**
 * 频道只读视图：把 `<cwd>/.local/agent-work/channel/<topic>/MESSAGES.md` 解析成结构化数据。
 *
 * 条目格式由 `post.ts` 的 `formatPostEntry` 定义（本模块只读不写）：
 * `## <时间> · <作者>[ · [CLOSED]]` + 空行 + 正文 + `\n---\n`
 *
 * 纯 fs + 纯函数，无 SDK 依赖，可单测。
 */
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChannelMessage, ChannelSummary } from "@percho/shared";
import { channelRoot, topicDir, validateTopic } from "./init";
import { MESSAGES_FILE } from "./post";

/** 标题行前缀：`## ...`；内容由 `parseHeader` 兼容新旧两种写法 */
const HEADER_PREFIX = /^##\s+/;

/**
 * 解析标题行，兼容两种历史写法：
 * - 现行：`2026-12-17 11:29 · 01a1e210`（可带 `· [CLOSED]`）
 * - 早期：`[会话B] 19:35` / 仅 `[会话A]`（没有 `·` 分隔，作者写在方括号里）
 */
function parseHeader(line: string): { at: string; author: string; closed: boolean } | null {
	if (!HEADER_PREFIX.test(line)) return null;
	const raw = line.replace(HEADER_PREFIX, "").trim();
	if (!raw) return null;
	const closed = /·\s*\[CLOSED\]/.test(raw);
	const parts = raw
		.split("·")
		.map((part) => part.trim())
		.filter((part) => part.length > 0 && part !== "[CLOSED]");
	if (parts.length >= 2) {
		return { at: parts[0] ?? "", author: (parts[1] ?? "").replace(/^\[|\]$/g, ""), closed };
	}
	const legacy = /^\[([^\]]+)\]\s*(.*)$/.exec(raw);
	if (legacy) return { at: legacy[2] ?? "", author: legacy[1] ?? "unknown", closed };
	return { at: raw, author: "unknown", closed };
}
const PREVIEW_CHARS = 80;

/**
 * topic 直接拼进路径，必须先挡穿越：只允许单段目录名。
 * 与 `channel_list` 工具的限制保持一致（频道是 `channel/` 下的一级目录）。
 */
export function isSafeTopic(topic: string): boolean {
	return topic.length > 0 && !topic.includes("/") && !topic.includes("\\") && topic !== "." && topic !== "..";
}

/** 解析 MESSAGES.md 为消息数组（按文件顺序 = 时间正序） */
export function parseMessages(topic: string, markdown: string): ChannelMessage[] {
	const out: ChannelMessage[] = [];
	let current: { at: string; author: string; closed: boolean; body: string[] } | null = null;

	const flush = () => {
		if (!current) return;
		const body = current.body
			.join("\n")
			// 末尾的 `---` 是条目分隔符，不是正文
			.replace(/\n*-{3,}\s*$/, "")
			.trim();
		out.push({
			id: `${topic}#${out.length}`,
			at: current.at,
			author: current.author,
			closed: current.closed,
			body,
		});
		current = null;
	};

	for (const line of markdown.split(/\r?\n/)) {
		const header = parseHeader(line);
		if (header) {
			flush();
			current = { ...header, body: [] };
			continue;
		}
		if (current) current.body.push(line);
	}
	flush();
	return out;
}

/** 单行预览：取正文首个非空行，超长截断 */
function previewOf(body: string): string {
	const line = body.split("\n").find((l) => l.trim().length > 0) ?? "";
	const flat = line.trim();
	return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS)}…` : flat;
}

/** 列出频道目录下的所有频道（无 MESSAGES.md 的子目录跳过） */
export async function listChannels(
	cwd: string,
	subscribersByTopic: ReadonlyMap<string, number>,
): Promise<ChannelSummary[]> {
	const root = channelRoot(cwd);
	let topics: string[];
	try {
		topics = await readdir(root);
	} catch {
		// 频道根不存在 = 该项目还没用过频道
		return [];
	}
	const out: ChannelSummary[] = [];
	for (const topic of topics.sort((a, b) => a.localeCompare(b))) {
		if (!isSafeTopic(topic)) continue;
		let markdown: string;
		try {
			markdown = await readFile(join(root, topic, MESSAGES_FILE), "utf8");
		} catch {
			// 目录里没有 MESSAGES.md（可能只有 spec/plan），不算频道
			continue;
		}
		const messages = parseMessages(topic, markdown);
		const last = messages.at(-1);
		out.push({
			topic,
			messageCount: messages.length,
			lastAt: last?.at ?? null,
			lastPreview: last ? previewOf(last.body) : null,
			closed: last?.closed ?? false,
			subscribers: subscribersByTopic.get(topic) ?? 0,
		});
	}
	return out;
}

/** 读单个频道的全部消息（文件不存在返回空数组，不抛错） */
export async function readChannelMessages(cwd: string, topic: string): Promise<ChannelMessage[]> {
	if (!isSafeTopic(topic)) return [];
	try {
		const markdown = await readFile(join(channelRoot(cwd), topic, MESSAGES_FILE), "utf8");
		return parseMessages(topic, markdown);
	} catch {
		return [];
	}
}

/**
 * 新建频道：校验名字 → `mkdir -p` → 落一个空 MESSAGES.md。
 *
 * 为什么必须创建 MESSAGES.md：`listChannels` 以它作为「这是频道」的判据（只有 spec/plan 的目录不算）。
 * 已存在时不动任何内容，直接返回成功（幂等）。
 */
export async function createChannel(cwd: string, topic: string): Promise<{ ok: boolean; error?: string }> {
	const invalid = validateTopic(topic.trim());
	if (invalid) return { ok: false, error: invalid };
	const name = topic.trim();
	const dir = topicDir(cwd, name);
	const file = join(dir, MESSAGES_FILE);
	try {
		await mkdir(dir, { recursive: true });
		// 'wx' = 仅当文件不存在时创建：已存在就跳过，绝不截断已有消息
		try {
			await writeFile(file, "", { encoding: "utf8", flag: "wx" });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
		await access(file);
		return { ok: true };
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
}

/**
 * 删除频道：整目录连 `MESSAGES.md` 一起删掉（不可恢复，调用方必须先确认）。
 * topic 名同样先过 `validateTopic`，避免 `../` 之类把删除范围带出频道根。
 */
export async function deleteChannel(cwd: string, topic: string): Promise<{ ok: boolean; error?: string }> {
	const invalid = validateTopic(topic.trim());
	if (invalid) return { ok: false, error: invalid };
	try {
		await rm(topicDir(cwd, topic.trim()), { recursive: true, force: true });
		return { ok: true };
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
}

/**
 * 重命名频道：改目录名，`MESSAGES.md` 与全部留言原地保留。
 *
 * 已知副作用（调用方必须在 UI 上告知）：订阅按 topic 名登记，**已订阅旧名的会话不会自动跟随**，
 * 需要它们重新订阅。订阅是各会话扩展闭包里的状态，宿主无法代改。
 */
export async function renameChannel(
	cwd: string,
	from: string,
	to: string,
): Promise<{ ok: boolean; error?: string }> {
	const invalidFrom = validateTopic(from.trim());
	if (invalidFrom) return { ok: false, error: invalidFrom };
	const invalidTo = validateTopic(to.trim());
	if (invalidTo) return { ok: false, error: invalidTo };
	const fromName = from.trim();
	const toName = to.trim();
	if (fromName === toName) return { ok: true };
	const toDir = topicDir(cwd, toName);
	try {
		await access(toDir);
		// 目标已存在：拒绝，绝不覆盖另一个频道
		return { ok: false, error: "target exists" };
	} catch {
		// 不存在才是正常路径
	}
	try {
		await rename(topicDir(cwd, fromName), toDir);
		return { ok: true };
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
}

/**
 * 频道是否已归档（最后一条消息带 `[CLOSED]`）。
 *
 * 归档语义：频道完结，**不再接受新留言**。写入方（工具与人类发帖）都必须先问这里，
 * 否则「已归档」就只是个标签，与界面上的过滤语义不符。
 */
export async function isChannelClosed(cwd: string, topic: string): Promise<boolean> {
	if (!isSafeTopic(topic)) return false;
	const messages = await readChannelMessages(cwd, topic);
	return messages.at(-1)?.closed ?? false;
}
