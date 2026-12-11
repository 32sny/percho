import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	createChannel,
	deleteChannel,
	isChannelClosed,
	isSafeTopic,
	listChannels,
	parseMessages,
	readChannelMessages,
	renameChannel,
} from "../src/tools/channel-watch/view";

const roots: string[] = [];
function makeCwd(): string {
	const dir = mkdtempSync(join(tmpdir(), "percho-channel-view-"));
	roots.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function writeMessages(cwd: string, topic: string, body: string): void {
	const dir = join(cwd, ".local", "agent-work", "channel", topic);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "MESSAGES.md"), body, "utf8");
}

const ENTRY = (at: string, author: string, text: string, closed = false) =>
	`## ${at} · ${author}${closed ? " · [CLOSED]" : ""}\n\n${text}\n\n---\n`;

describe("parseMessages", () => {
	it("解析单条消息：时间、作者、正文、非关闭", () => {
		const [msg] = parseMessages("demo", ENTRY("2026-12-17 11:29", "01a1e210", "第一句话"));
		expect(msg).toMatchObject({
			id: "demo#0",
			at: "2026-12-17 11:29",
			author: "01a1e210",
			closed: false,
			body: "第一句话",
		});
	});

	it("解析多条消息并保持文件顺序", () => {
		const md = ENTRY("2026-12-17 11:29", "aaaa1111", "一") + ENTRY("2026-12-17 11:31", "bbbb2222", "二");
		const msgs = parseMessages("demo", md);
		expect(msgs.map((m) => m.body)).toEqual(["一", "二"]);
		expect(msgs.map((m) => m.id)).toEqual(["demo#0", "demo#1"]);
	});

	it("CLOSED 标记落在该条消息上", () => {
		const msgs = parseMessages("demo", ENTRY("2026-12-17 12:00", "aaaa1111", "收工", true));
		expect(msgs[0]?.closed).toBe(true);
	});

	it("缺少作者时回落 unknown", () => {
		const [msg] = parseMessages("demo", "## 2026-12-17 11:29\n\n没有作者\n\n---\n");
		expect(msg?.author).toBe("unknown");
	});

	it("正文内部的 --- 保留，只有末尾分隔符被去掉", () => {
		const md = "## 2026-12-17 11:29 · aaaa1111\n\n上半\n\n---\n\n下半\n\n---\n";
		const [msg] = parseMessages("demo", md);
		expect(msg?.body).toBe("上半\n\n---\n\n下半");
	});

	it("空文件返回空数组", () => {
		expect(parseMessages("demo", "")).toEqual([]);
	});

	it("兼容早期格式：[会话B] 时间 / 仅 [会话A]（无 · 分隔）", () => {
		const md = "## [会话B] 19:35\n\n第一段\n\n---\n## [会话A]\n\n第二段\n\n---\n";
		const msgs = parseMessages("demo", md);
		expect(msgs[0]).toMatchObject({ author: "会话B", at: "19:35", body: "第一段" });
		expect(msgs[1]).toMatchObject({ author: "会话A", at: "", body: "第二段" });
	});

	it("现行格式带 CLOSED 时作者不被吞掉", () => {
		const [msg] = parseMessages("demo", ENTRY("2026-12-17 12:00", "01a152c1", "收工", true));
		expect(msg).toMatchObject({ author: "01a152c1", at: "2026-12-17 12:00", closed: true });
	});
});

describe("isSafeTopic", () => {
	it("拒绝路径穿越与多段路径", () => {
		for (const bad of ["..", ".", "a/b", "a\\b", ""]) {
			expect(isSafeTopic(bad)).toBe(false);
		}
	});

	it("接受普通单段目录名", () => {
		expect(isSafeTopic("channel-wakeup-impl")).toBe(true);
	});
});

describe("listChannels / readChannelMessages", () => {
	it("列出频道并带上最后一条消息的摘要与关闭态", async () => {
		const cwd = makeCwd();
		writeMessages(cwd, "alpha", ENTRY("2026-12-17 10:00", "aaaa1111", "旧消息"));
		writeMessages(cwd, "beta", ENTRY("2026-12-17 11:00", "bbbb2222", "新消息", true));

		const list = await listChannels(cwd, new Map([["beta", 2]]));
		expect(list.map((c) => c.topic)).toEqual(["alpha", "beta"]);
		expect(list[0]).toMatchObject({
			messageCount: 1,
			lastAt: "2026-12-17 10:00",
			closed: false,
			subscribers: 0,
		});
		expect(list[1]).toMatchObject({ lastPreview: "新消息", closed: true, subscribers: 2 });
	});

	it("没有 MESSAGES.md 的子目录不算频道", async () => {
		const cwd = makeCwd();
		mkdirSync(join(cwd, ".local", "agent-work", "channel", "only-spec"), { recursive: true });
		expect(await listChannels(cwd, new Map())).toEqual([]);
	});

	it("频道根不存在时返回空列表而不是抛错", async () => {
		expect(await listChannels(makeCwd(), new Map())).toEqual([]);
	});

	it("读消息：正常返回，topic 穿越或不存在时返回空", async () => {
		const cwd = makeCwd();
		writeMessages(cwd, "alpha", ENTRY("2026-12-17 10:00", "aaaa1111", "内容"));
		expect((await readChannelMessages(cwd, "alpha")).map((m) => m.body)).toEqual(["内容"]);
		expect(await readChannelMessages(cwd, "../etc")).toEqual([]);
		expect(await readChannelMessages(cwd, "missing")).toEqual([]);
	});
});

describe("createChannel", () => {
	it("建出可被列出的空频道（0 条、无最后时间）", async () => {
		const cwd = makeCwd();
		const result = await createChannel(cwd, "new-topic");
		expect(result.ok).toBe(true);

		const list = await listChannels(cwd, new Map());
		expect(list).toHaveLength(1);
		expect(list[0]).toMatchObject({ topic: "new-topic", messageCount: 0, lastAt: null, closed: false });
	});

	it("已存在时不截断已有消息（幂等）", async () => {
		const cwd = makeCwd();
		writeMessages(cwd, "existing", ENTRY("2026-12-17 10:00", "aaaa1111", "旧内容"));

		const result = await createChannel(cwd, "existing");
		expect(result.ok).toBe(true);
		expect((await readChannelMessages(cwd, "existing")).map((m) => m.body)).toEqual(["旧内容"]);
	});

	it("非法名字被拒，且不建目录", async () => {
		const cwd = makeCwd();
		for (const bad of ["", ".", "..", "a/b", "-lead", "含中文"]) {
			const result = await createChannel(cwd, bad);
			expect(result.ok).toBe(false);
			expect(result.error).toBeTruthy();
		}
		expect(await listChannels(cwd, new Map())).toEqual([]);
	});

	it("名字两端空白被裁剪", async () => {
		const cwd = makeCwd();
		expect((await createChannel(cwd, "  padded  ")).ok).toBe(true);
		expect((await listChannels(cwd, new Map()))[0]?.topic).toBe("padded");
	});
});

describe("deleteChannel", () => {
	it("删掉频道目录，列表里不再出现", async () => {
		const cwd = makeCwd();
		writeMessages(cwd, "gone", ENTRY("2026-12-17 10:00", "aaaa1111", "内容"));
		expect(await listChannels(cwd, new Map())).toHaveLength(1);

		expect((await deleteChannel(cwd, "gone")).ok).toBe(true);
		expect(await listChannels(cwd, new Map())).toEqual([]);
		expect(await readChannelMessages(cwd, "gone")).toEqual([]);
	});

	it("非法名字被拒，且不误删频道根", async () => {
		const cwd = makeCwd();
		writeMessages(cwd, "keep", ENTRY("2026-12-17 10:00", "aaaa1111", "保留"));

		for (const bad of ["", "..", "a/b"]) {
			expect((await deleteChannel(cwd, bad)).ok).toBe(false);
		}
		expect(await listChannels(cwd, new Map())).toHaveLength(1);
	});

	it("删不存在的频道不报错（幂等）", async () => {
		const cwd = makeCwd();
		expect((await deleteChannel(cwd, "missing")).ok).toBe(true);
	});
});

describe("renameChannel", () => {
	it("改目录名但保留全部留言，列表里只出现新名字", async () => {
		const cwd = makeCwd();
		writeMessages(cwd, "old-name", ENTRY("2026-12-17 10:00", "aaaa1111", "历史内容"));

		expect((await renameChannel(cwd, "old-name", "new-name")).ok).toBe(true);
		const list = await listChannels(cwd, new Map());
		expect(list.map((c) => c.topic)).toEqual(["new-name"]);
		expect((await readChannelMessages(cwd, "new-name")).map((m) => m.body)).toEqual(["历史内容"]);
	});

	it("目标已存在时拒绝，不覆盖另一个频道", async () => {
		const cwd = makeCwd();
		writeMessages(cwd, "a", ENTRY("2026-12-17 10:00", "aaaa1111", "A"));
		writeMessages(cwd, "b", ENTRY("2026-12-17 10:00", "aaaa1111", "B"));

		expect((await renameChannel(cwd, "a", "b")).ok).toBe(false);
		expect((await readChannelMessages(cwd, "b")).map((m) => m.body)).toEqual(["B"]);
	});

	it("非法名字被拒；同名视为成功且不动内容", async () => {
		const cwd = makeCwd();
		writeMessages(cwd, "keep", ENTRY("2026-12-17 10:00", "aaaa1111", "保留"));

		expect((await renameChannel(cwd, "keep", "a/b")).ok).toBe(false);
		expect((await renameChannel(cwd, "keep", "keep")).ok).toBe(true);
		expect((await readChannelMessages(cwd, "keep")).map((m) => m.body)).toEqual(["保留"]);
	});
});

describe("isChannelClosed", () => {
	it("最后一条带 [CLOSED] 即视为已归档", async () => {
		const cwd = makeCwd();
		writeMessages(cwd, "done", ENTRY("2026-12-17 10:00", "aaaa1111", "收工", true));
		expect(await isChannelClosed(cwd, "done")).toBe(true);
	});

	it("进行中的频道与不存在的频道都不算归档", async () => {
		const cwd = makeCwd();
		writeMessages(cwd, "live", ENTRY("2026-12-17 10:00", "aaaa1111", "在聊"));
		expect(await isChannelClosed(cwd, "live")).toBe(false);
		expect(await isChannelClosed(cwd, "missing")).toBe(false);
	});

	it("非法 topic 直接返回 false（不穿越到别的目录）", async () => {
		expect(await isChannelClosed(makeCwd(), "../etc")).toBe(false);
	});
});
