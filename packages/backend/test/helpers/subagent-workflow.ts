import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
	type AssistantMessage,
	type Context,
	createAssistantMessageEventStream,
} from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { SessionMeta } from "@percho/shared";
import { expect, vi } from "vitest";
import { PiBackend } from "../../src/pi-backend";
import type { SessionRegistry } from "../../src/session/registry";

/**
 * fork 适配层（cac1fb9 调和）：上游测试正文使用 `getSessionBaseline` / `getLoadedSessions` /
 * `shutdown` 三个 API，fork 后端没有同名方法。这里在实例上装等价 shim：基线 = registry
 * 投影经 catalogMeta 装饰（与 openSession 返回契约一致）+ 内存消息；完成等待用 SDK 原生
 * `isStreaming`；收尾用 fork 的同步 `dispose()`。测试正文保持上游原样。
 */
type CompatBackend = PiBackend & {
	getSessionBaseline(id: string): { meta: SessionMeta; transcript: { messages: unknown[] } };
	getLoadedSessions(): { meta: SessionMeta; streaming: boolean }[];
	shutdown(): void;
};

export function latch() {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}
export function reply(content: AssistantMessage["content"], aborted = false): AssistantMessage {
	return {
		role: "assistant",
		api: "openai-completions",
		provider: "async-fixture",
		model: "fixture",
		timestamp: Date.now(),
		stopReason: aborted ? "aborted" : content.some((b) => b.type === "toolCall") ? "toolUse" : "stop",
		content,
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
	};
}
export const textReply = (text: string) => reply([{ type: "text", text }]);
// 参数类型从 SDK 的 content 联合精确提取（上游原文是 object，配不上 1.7.0 的 JsonObject）
type ToolCallArguments = Extract<AssistantMessage["content"][number], { type: "toolCall" }>["arguments"];
export const callReply = (name: string, args: ToolCallArguments, id = name) =>
	reply([{ type: "toolCall", id, name, arguments: args }]);
export const isParentReport = (message: Context["messages"][number]) =>
	message.role === "user" &&
	(typeof message.content === "string"
		? message.content.startsWith("Delegated round reports (")
		: message.content.some(
				(block) => block.type === "text" && block.text.startsWith("Delegated round reports ("),
			));
export const lastUserIndex = (context: Context) =>
	context.messages.findLastIndex((message) => message.role === "user" && !isParentReport(message));
export function lastUser(context: Context): string {
	return JSON.stringify(context.messages[lastUserIndex(context)]?.content);
}

/** Real production backend/SDK/files. Only the external model transport is replaced. */
export async function workflow(
	answer: (context: Context, signal?: AbortSignal) => AssistantMessage | Promise<AssistantMessage>,
	{
		codemode = false,
		abortResponse,
		onAbort,
		permissionGates = false,
		projectTrust = false,
		channelWatchEnabled = false,
		retry = { enabled: false },
	}: {
		codemode?: boolean;
		abortResponse?: Promise<void>;
		onAbort?: () => void;
		permissionGates?: boolean;
		projectTrust?: boolean;
		channelWatchEnabled?: boolean;
		retry?: { enabled: boolean; maxRetries?: number; baseDelayMs?: number };
	} = {},
) {
	const base = resolve("../../.local/tmp/subagent-async");
	await mkdir(base, { recursive: true });
	const root = await mkdtemp(join(base, "case-"));
	const cwd = join(root, "project"),
		agentDir = join(root, "agent");
	await mkdir(cwd);
	await mkdir(agentDir);
	vi.stubEnv("HOME", root);
	vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
	// 在 Percho 桌面端自带的终端/代理里运行时，外部环境可能注入指向已安装应用的 PI_PACKAGE_DIR，
	// 会让 SDK 读旧版模板/主题而不是 node_modules；置空以回到正常的 findNodePackageDir 行为。
	vi.stubEnv("PI_PACKAGE_DIR", "");
	await writeFile(
		join(agentDir, "settings.json"),
		JSON.stringify({
			cacheWarming: "off",
			retry,
			compaction: { enabled: false },
			channelWatchEnabled,
		}),
	);
	await writeFile(join(agentDir, "codemode.json"), JSON.stringify({ enabled: codemode, only: codemode }));
	const requests: Context[] = [];
	vi.spyOn(ModelRuntime.prototype, "streamSimple").mockImplementation((_model, context, options) => {
		const stream = createAssistantMessageEventStream();
		let finished = false;
		const finish = (message: AssistantMessage) => {
			if (finished) return;
			finished = true;
			if (message.stopReason === "error") {
				stream.push({ type: "error", reason: "error", error: message });
				return;
			}
			stream.push({
				type: "done",
				// SDK 1.7.0 的 done 事件声明联合缺 "aborted"（声明疏漏；运行时值保持上游原样）
				reason: (message.stopReason === "toolUse"
					? "toolUse"
					: message.stopReason === "aborted"
						? "aborted"
						: "stop") as never,
				message,
			});
		};
		if (options?.signal?.aborted) {
			finish(reply([], true));
			return stream;
		}
		requests.push(structuredClone(context));
		const abort = () => {
			onAbort?.();
			if (abortResponse) void abortResponse.then(() => finish(reply([], true)));
			else finish(reply([], true));
		};
		options?.signal?.addEventListener("abort", abort, { once: true });
		void Promise.resolve(answer(context, options?.signal))
			.then(finish)
			.finally(() => options?.signal?.removeEventListener("abort", abort));
		return stream;
	});
	const backend = new PiBackend({
		projectTrust,
		permissionGates,
		subagentPreferBuiltin: true,
	}) as CompatBackend;
	{
		const registryOf = () => (backend as unknown as { registry: SessionRegistry }).registry;
		// 上游 baseline.transcript 是 live-transcript 子系统的规范化投影（含嵌套子代理产物合并）；
		// fork 不移植该子系统，这里做测试需要的最小文本投影：{ kind, text } 逐条。
		const textOf = (content: unknown): string => {
			if (typeof content === "string") return content;
			if (!Array.isArray(content)) return "";
			return content
				.filter((block): block is { type: string; text: string } =>
					Boolean(block && typeof block === "object" && (block as { type?: unknown }).type === "text"),
				)
				.map((block) => block.text)
				.join("\n");
		};
		const baselineOf = (id: string) => {
			const entry = registryOf().get(id);
			if (!entry) throw new Error(`Session not found: ${id}`);
			const meta = (backend as unknown as { catalogMeta: (meta: SessionMeta) => SessionMeta }).catalogMeta(
				registryOf().toMeta(entry),
			);
			const messages = (entry.session.messages as ReadonlyArray<{ role: string; content?: unknown }>).map(
				(message) => ({ kind: message.role, text: textOf(message.content) }),
			);
			return {
				meta,
				transcript: {
					messages,
					pendingMessages: [],
					compactionPause: null,
					phase: entry.session.isStreaming ? "streaming" : "idle",
					agentActive: entry.session.isStreaming,
					streaming: entry.session.isStreaming,
					compacting: entry.session.isCompacting,
				},
			};
		};
		Object.assign(backend, {
			getSessionBaseline: baselineOf,
			getLoadedSessions: () =>
				registryOf()
					.list()
					.map((entry) => ({
						meta: baselineOf(entry.session.sessionId).meta,
						streaming: entry.session.isStreaming,
						compacting: entry.session.isCompacting,
						pendingMessages: [],
					})),
			shutdown: () => backend.dispose(),
		});
	}
	await backend.settings.addCustomProvider({
		id: "async-fixture",
		api: "openai-completions",
		baseUrl: "https://example.invalid",
		apiKey: "private-fixture",
		models: [{ id: "fixture", contextWindow: 128000, maxTokens: 1024 }],
	});
	return {
		backend,
		cwd,
		agentDir,
		requests,
		create: () => backend.createSession({ cwd, provider: "async-fixture", modelId: "fixture" }),
		async run(id: string, text: string) {
			await backend.prompt(id, text);
			await expect
				.poll(() => backend.getLoadedSessions().find((s) => s.meta.sessionId === id)?.streaming)
				.toBe(false);
			return backend.getSessionBaseline(id);
		},
		async close() {
			try {
				backend.dispose();
			} finally {
				vi.restoreAllMocks();
				vi.unstubAllEnvs();
				await rm(root, { recursive: true, force: true });
			}
		},
	};
}
