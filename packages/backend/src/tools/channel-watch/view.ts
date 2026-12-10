/**
 * 频道只读视图：把 `<cwd>/.local/agent-work/channel/<topic>/MESSAGES.md` 解析成结构化数据。
 *
 * 条目格式由 `post.ts` 的 `formatPostEntry` 定义（本模块只读不写）：
 * `## <时间> · <作者>[ · [CLOSED]]` + 空行 + 正文 + `\n---\n`
 *
 * 纯 fs + 纯函数，无 SDK 依赖，可单测。
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChannelMessage, ChannelSummary } from "@percho/shared";
import { channelRoot } from "./init";
import { MESSAGES_FILE } from "./post";

/** 标题行：`## 2026-12-17 11:29 · 01a1e210 · [CLOSED]`（作者与 CLOSED 都可缺省） */
const HEADER = /^##\s+(.+?)(?:\s+·\s+([^\s·]+))?(\s+·\s+\[CLOSED\])?\s*$/;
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
		const header = HEADER.exec(line);
		if (header) {
			flush();
			current = {
				at: header[1]?.trim() ?? "",
				author: header[2] ?? "unknown",
				closed: Boolean(header[3]),
				body: [],
			};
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
	subscribedTopics: readonly string[],
): Promise<ChannelSummary[]> {
	const root = channelRoot(cwd);
	let topics: string[];
	try {
		topics = await readdir(root);
	} catch {
		// 频道根不存在 = 该项目还没用过频道
		return [];
	}
	const subscribed = new Set(subscribedTopics);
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
			subscribed: subscribed.has(topic),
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
