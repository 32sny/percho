import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import {
	createBashTool,
	createFindTool,
	ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type { ExtensionDialogRequest } from "@percho/shared";
import { afterEach, expect, it, vi } from "vitest";
import { ExtensionDialogHost } from "../src/session/extension-dialog-host";
import { makeUiContext } from "../src/session/ui-context";
import { latch, textReply, workflow } from "./helpers/subagent-workflow";

const directories: string[] = [];
async function directory() {
	const parent = resolve("../../.local/tmp/sdk-upgrade-compat");
	await mkdir(parent, { recursive: true });
	const dir = await mkdtemp(join(parent, "case-"));
	directories.push(dir);
	vi.stubEnv("HOME", dir);
	vi.stubEnv("PI_CODING_AGENT_DIR", join(dir, "agent"));
	return dir;
}
afterEach(async () => {
	vi.unstubAllEnvs();
	await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it("官方 1.5.1 生成的历史保持分支、上下文编辑和嵌套结果，可继续并再次打开", async () => {
	const f = await workflow(() => textReply("continued"));
	try {
		// Generated with the official 1.5.1 SessionManager; only cwd is substituted for isolation.
		const fixture = await readFile(new URL("./fixtures/pi-1.5.1-session.jsonl", import.meta.url), "utf8");
		const original = fixture.replaceAll("__FIXTURE_CWD__", JSON.stringify(f.cwd).slice(1, -1));
		const path = join(f.agentDir, "sessions", "legacy.jsonl");
		await mkdir(join(f.agentDir, "sessions"), { recursive: true });
		await writeFile(path, original);
		const meta = await f.backend.openSession(path);
		expect(meta.sessionId).toBe("01a22d04-018c-773f-9e7e-a49e03f242e3");
		expect(meta.model).toEqual({ provider: "async-fixture", modelId: "fixture" });
		expect(meta.thinkingLevel).toBe("off");
		const baseline = f.backend.getSessionBaseline(meta.sessionId);
		// fork 适配（cac1fb9 调和）：嵌套产物（percho-ui-result custom 条目）不属于活跃上下文，
		// 在 SessionManager 条目级验证保留；活跃视图（分支选择 + context_edit 擦除）用转录投影验证。
		const entriesJson = JSON.stringify(SessionManager.open(path).getEntries());
		expect(entriesJson).toContain("legacy report");
		expect(entriesJson).toContain("image/png");
		expect(JSON.stringify(baseline.transcript)).toContain("legacy final");
		expect(JSON.stringify(baseline.transcript)).not.toContain("obsolete answer");
		await f.run(meta.sessionId, "continue legacy");
		expect(f.requests).toHaveLength(1);
		expect(JSON.stringify(f.requests[0].messages)).not.toContain("iVBORw0KGgo");
		await f.backend.closeSession(meta.sessionId);
		const reopened = await f.backend.openSession(path);
		expect(reopened.sessionId).toBe(meta.sessionId);
		const branch = SessionManager.open(path).getBranch();
		expect(
			branch.filter(
				(entry) =>
					entry.type === "message" &&
					entry.message.role === "user" &&
					JSON.stringify(entry.message.content).includes("continue legacy"),
			),
		).toHaveLength(1);
		expect(JSON.stringify(f.backend.getSessionBaseline(meta.sessionId).transcript)).toContain("continued");
		expect((await readFile(path, "utf8")).startsWith(original)).toBe(true);
		expect(
			SessionManager.open(path)
				.getEntries()
				.some((entry) => entry.type === "context_edit"),
		).toBe(true);
	} finally {
		await f.close();
	}
});

it("普通历史、派生历史和显式子目录各归其主，离线改名不搬文件", async () => {
	const f = await workflow(() => textReply("fork point"));
	try {
		const parent = await f.create();
		const file = parent.sessionFile!;
		expect(file.startsWith(join(f.agentDir, "sessions") + sep)).toBe(true);
		await f.run(parent.sessionId, "first turn");
		const fork = await f.backend.forkSession(parent.sessionId, { text: "fork point" });
		expect(fork.sessionId).not.toBe(parent.sessionId);
		expect(dirname(fork.sessionFile!)).toBe(dirname(file));
		expect(SessionManager.open(fork.sessionFile!).getHeader()?.parentSession).toBe(file);
		await f.backend.closeSession(parent.sessionId);
		await f.backend.setSessionName(parent.sessionId, "renamed", f.cwd);
		expect(SessionManager.findById(f.cwd, parent.sessionId)).toBe(file);
		expect(SessionManager.open(file).getSessionName()).toBe("renamed");

		const children = join(f.agentDir, "sessions-subagents", "explicit");
		const child = SessionManager.create(f.cwd, children);
		expect(child.getSessionDir()).toBe(children);
		child.appendMessage({ role: "user", content: "child turn", timestamp: Date.now() });
		child.appendMessage(textReply("child result"));
		expect(SessionManager.findById(f.cwd, child.getSessionId())).toBeUndefined();
		expect(SessionManager.findById(f.cwd, child.getSessionId(), children)).toBe(child.getSessionFile());
		expect(SessionManager.open(child.getSessionFile()!, children).getSessionDir()).toBe(children);
	} finally {
		await f.close();
	}
});

it("旧通知设置迁移保持缓存选择和无关字段，多次读取保存不重置选择", async () => {
	const dir = await directory();
	const path = join(dir, "settings.json");
	await writeFile(path, JSON.stringify({ showCacheMissNotices: false, cacheWarming: "off", custom: "keep" }));
	const settings = SettingsManager.create(dir, dir);
	expect(settings.getNotices()).toEqual({
		cacheMisses: false,
		cacheWarming: false,
		compactionCosts: false,
		reasoningDrops: false,
	});
	settings.setNotice("cacheMisses", true);
	await settings.flush();
	const reopened = SettingsManager.create(dir, dir);
	expect(reopened.getNotices().cacheMisses).toBe(true);
	expect(reopened.getNotices().reasoningDrops).toBe(false);
	expect(reopened.getCacheWarmingMode()).toBe("off");
	expect(JSON.parse(await readFile(path, "utf8")).custom).toBe("keep");
});

// 该用例真的调 SDK 的 find（建临时目录 + 多次 glob）。Windows CI 用 --maxWorkers=2 时
// 实测会撞默认 5000ms（CI: "Test timed out in 5000ms"），与逻辑无关，给 30s 预算。
it("find 的路径模式相对搜索目录，./ 和跨层模式得到各自匹配", { timeout: 30_000 }, async () => {
	// fork 适配：不做 HOME/PI_CODING_AGENT_DIR 重定向。SDK 的 fd 解析缓存落在真实 HOME
	// 下的 bin 目录（ensureTool 缓存命中即返）；重定向到空 temp 会出发 GitHub 联网
	// 下载，离线/代理环境下挂死（已用 repro-find2.mjs 单变量二分验证）。
	// 本测试只断言 glob 模式语义，不接触 settings/agent 配置，不需要环境隔离。
	const dir = await mkdtemp(join(tmpdir(), "sdk-upgrade-find-"));
	directories.push(dir);
	await mkdir(join(dir, "src"), { recursive: true });
	await mkdir(join(dir, "nested", "src"), { recursive: true });
	await writeFile(join(dir, "src", "top.ts"), "top");
	await writeFile(join(dir, "nested", "src", "deep.ts"), "deep");
	const find = createFindTool(dir);
	const run = async (pattern: string) =>
		JSON.stringify((await find.execute("find", { pattern, path: dir })).content);
	const relative = await run("src/*.ts");
	expect(relative).toContain("top.ts");
	expect(relative).not.toContain("deep.ts");
	expect(await run("./src/*.ts")).toBe(relative);
	expect(await run("**/src/*.ts")).toContain("deep.ts");
});

it("bash 完整输出不能保存时仍返回截断内容和真实原因", async () => {
	const dir = await directory();
	const blocked = join(dir, "not-a-directory");
	await writeFile(blocked, "fixture");
	vi.stubEnv("TMPDIR", blocked);
	vi.stubEnv("TEMP", blocked);
	vi.stubEnv("TMP", blocked);
	const bash = createBashTool(dir, {
		operations: {
			exec: async (_command, _cwd, options) => {
				options.onData(Buffer.from("large-output\n".repeat(200000)));
				return { exitCode: 0 };
			},
		},
	});
	const result = await bash.execute("bash-output", { command: "synthetic output" });
	expect(result.details?.fullOutputError).toBeTruthy();
	expect(result.details?.fullOutputPath).toBeUndefined();
	expect(JSON.stringify(result.content)).toContain("large-output");
	expect(JSON.stringify(result.content)).toContain("Could not save");
});

it("blockedKind 只是提示，真实对话仍等待答复且 abort 按取消结算", async () => {
	const requests: ExtensionDialogRequest[] = [];
	const host = new ExtensionDialogHost({
		onRequest: (request) => requests.push(request),
		onResolved: () => {},
	});
	host.bind("isolated-dialog");
	const ui = makeUiContext({ dialogs: host });
	const confirm = ui.confirm("Question", "Approve?", { blockedKind: "permission" });
	expect(host.listPending()).toHaveLength(1);
	host.respond(requests[0].id, { confirmed: false });
	await expect(confirm).resolves.toBe(false);
	const controller = new AbortController();
	// fork 适配：上游原文 blockedKind 是 "login"，但 SDK 1.7.0 声明联合只有 permission/question/auth；
	// 被测语义（blockedKind 仅为提示、abort 按取消结算）与具体 kind 无关，取语义最近的合法值。
	const input = ui.input("Login", undefined, { blockedKind: "auth", signal: controller.signal });
	const select = ui.select("Choose", ["one"], { blockedKind: "question", signal: controller.signal });
	controller.abort();
	await expect(input).resolves.toBeUndefined();
	await expect(select).resolves.toBeUndefined();
	expect(host.listPending()).toEqual([]);
	host.dispose();
});

it("切换模型时保留会话档位，只在目标模型不支持时收敛并返回实际档位，且串行化并发写入", async () => {
	const provider = "openai-codex";
	const modelId = "gpt-6.2-sol";
	const f = await workflow(() => ({
		...textReply("ok"),
		api: "openai-codex-responses",
		provider,
		model: modelId,
	}));
	try {
		const auth = join(f.agentDir, "auth.json");
		await writeFile(
			auth,
			JSON.stringify({
				...JSON.parse(await readFile(auth, "utf8")),
				[provider]: {
					type: "oauth",
					access: "offline-fixture",
					refresh: "offline-fixture",
					expires: 9_999_999_999_999,
				},
			}),
		);
		const settings = join(f.agentDir, "settings.json");
		await writeFile(
			settings,
			JSON.stringify({ ...JSON.parse(await readFile(settings, "utf8")), defaultThinkingLevel: "max" }),
		);
		await f.backend.settings.listProviders();
		const opened = await f.backend.createSession({ cwd: f.cwd, provider, modelId: "gpt-6.3-astra" });
		assert(opened.sessionFile?.startsWith(`${join(f.agentDir, "sessions")}${sep}`));
		await f.backend.setThinkingLevel(opened.sessionId, "medium");
		for (let i = 0; i < 2; i++) {
			const selection = await f.backend.setModel(opened.sessionId, provider, modelId);
			expect(f.backend.getSessionBaseline(opened.sessionId).meta).toMatchObject({
				model: { provider, modelId },
				thinkingLevel: "medium",
			});
			expect(selection).toEqual({ thinkingLevel: "medium" });
		}
		// 本 fork 会话文件在首条消息后才落盘（SessionMeta 注释约定）；先发一条消息持久化再关闭重开
		await f.run(opened.sessionId, "hello");
		expect((await f.backend.closeSession(opened.sessionId)).closed).toBe(true);
		const reopened = await f.backend.openSession(opened.sessionFile);
		expect(reopened).toMatchObject({ model: { provider, modelId }, thinkingLevel: "medium" });
		expect(await f.backend.setModel(reopened.sessionId, "async-fixture", "fixture")).toEqual({
			thinkingLevel: "off",
		});

		const checkingAuth = latch();
		const authChecked = latch();
		const checkAuth = ModelRuntime.prototype.checkAuth;
		vi.spyOn(ModelRuntime.prototype, "checkAuth").mockImplementationOnce(async function (
			this: ModelRuntime,
			id,
			options,
		) {
			checkingAuth.resolve();
			await authChecked.promise;
			return checkAuth.call(this, id, options);
		});
		const switching = f.backend.setModel(reopened.sessionId, provider, modelId);
		await checkingAuth.promise;
		const choosingHigh = f.backend.setThinkingLevel(reopened.sessionId, "high");
		authChecked.resolve();
		await switching;
		expect(await choosingHigh).toEqual({ thinkingLevel: "high" });
		expect(f.backend.getSessionBaseline(reopened.sessionId).meta).toMatchObject({
			model: { provider, modelId },
			thinkingLevel: "high",
		});
	} finally {
		await f.close();
	}
}, 30_000);
