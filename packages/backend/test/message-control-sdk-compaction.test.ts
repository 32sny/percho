import type { AssistantMessage, SystemMessage, TranscriptContext } from "@earendil-works/pi-ai";
import type {
	AgentSession,
	ExtensionFactory,
	SessionManager,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { MessagePayload } from "@percho/shared";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import type { MessageControlHandle } from "../src/session/message-control";
import {
	assistantTurn,
	cleanupSdkTest,
	type Gate,
	gate,
	isSummaryRequest,
	MODEL_20K,
	messageText,
	requireControl,
	response,
	SUMMARY_MARKER,
	sdkFixture,
	textTurn,
	waitForCondition,
	withTimeout,
} from "./message-control-sdk-harness";

/**
 * 真实压缩入口（session.compact / 阈值 / 溢出）、托管模式，以及请求前自动压缩的受理 ACK。
 *
 * 控制器一律用真实 `enableMessageControl`，不 mock 图片归一化、不写私有队列或 host 标志。
 */

afterEach(async () => {
	await cleanupSdkTest();
});

const COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
const COMPACTION_SETTINGS = {
	compaction: { enabled: true, reserveTokens: 2_000, keepRecentTokens: 2_000 },
	retry: { enabled: false },
	cacheWarming: "off" as const,
};

/**
 * 图片夹具用同一份压缩设置，但显式关掉自动缩放：这些用例只验证 1x1 payload 的原文
 * 透传、恢复身份与压缩批次，不验证缩放器；默认 autoResize 的真实缩放路径由
 * `message-control-sdk-image.test.ts` 覆盖。关缩放后仍是真实 `_normalizePromptImages`
 * 路径（不 mock），合法 PNG 原样投递。
 */
const IMAGE_SETTINGS = { ...COMPACTION_SETTINGS, images: { autoResize: false } };

/** 真实 1x1 PNG（与 compaction-image 夹具同一份合法编码），不用 AQIDBA 这类假字节。 */
const PNG_1X1 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lP3xWQAAAABJRU5ErkJggg==";

function usage(totalTokens: number): AssistantMessage["usage"] {
	return {
		input: totalTokens,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens,
		cost: COST,
	};
}

function assistantHistory(
	manager: SessionManager,
	timestamp: number,
	options: {
		totalTokens?: number;
		text?: string;
		stopReason?: AssistantMessage["stopReason"];
		errorMessage?: string;
	} = {},
) {
	manager.appendMessage({
		role: "assistant",
		api: MODEL_20K.api,
		provider: MODEL_20K.provider,
		model: MODEL_20K.id,
		timestamp,
		stopReason: options.stopReason ?? "stop",
		...(options.errorMessage ? { errorMessage: options.errorMessage } : {}),
		content: [{ type: "text", text: options.text ?? "ack" }],
		usage: usage(options.totalTokens ?? 1_000),
	});
}

/** 真实 SessionManager 历史：每轮约 1000 token，末尾 assistant 带完整 usage。 */
function compactionHistory(manager: SessionManager, options: { overflow?: boolean } = {}) {
	let timestamp = 1;
	for (let index = 0; index < 6; index++) {
		manager.appendMessage({
			role: "user",
			timestamp: timestamp++,
			content: [{ type: "text", text: `turn ${index} ${"x".repeat(4_000)}` }],
		});
		assistantHistory(manager, timestamp++, { totalTokens: 1_000, text: `answer ${index}` });
	}
	if (options.overflow) {
		assistantHistory(manager, timestamp, {
			totalTokens: 19_000,
			text: "partial",
			stopReason: "error",
			errorMessage: "prompt is too long: 25000 tokens > 20000 maximum",
		});
	} else {
		assistantHistory(manager, timestamp, { totalTokens: 19_000, text: "recent" });
	}
}

/** 只用于工具边界 gate；不等于控制器，也不改队列/仲裁。 */
const controlledGate: ToolDefinition = {
	name: "controlled_gate",
	label: "gate",
	description: "memory-only compaction test tool",
	parameters: Type.Object({}),
	execute: async (_id, _args, signal) => {
		signal?.addEventListener("abort", () => undefined, { once: true });
		return { content: [{ type: "text", text: "ok" }], details: {} };
	},
};

function identity(session: AgentSession, control: MessageControlHandle) {
	return {
		sessionId: session.sessionId,
		runtimeId: control.getSnapshot().runtimeId,
	};
}

function countUserText(session: AgentSession, text: string): number {
	return session.messages
		.filter((message) => message.role === "user")
		.filter((message) => messageText(message.content).includes(text)).length;
}

/** 真实 transcript 里带指定图片数据的用户消息数（content 先窄化成块数组，不走 any）。 */
function countUserImages(session: AgentSession, data: string): number {
	return session.messages
		.filter((message) => message.role === "user")
		.filter(
			(message) =>
				Array.isArray(message.content) &&
				message.content.some((item) => item.type === "image" && item.data === data),
		).length;
}

/** 默认文本载荷；需要验证载荷透传时显式传入图片/草稿。 */
function submit(
	session: AgentSession,
	control: MessageControlHandle,
	id: string,
	mode: "queue" | "steer" | "interrupt" = "queue",
	payload: MessagePayload = { text: id },
) {
	return control.submit({
		...identity(session, control),
		requestId: id,
		mode,
		payload,
	});
}

async function recoverAndResubmit(
	session: AgentSession,
	control: MessageControlHandle,
	messageId: string,
	text: string,
	requestId: string,
) {
	const recovered = control.recover({
		...identity(session, control),
		requestId: `${requestId}-recover`,
		messageId,
		expectedRevision: control.getSnapshot().revision,
	});
	if (!recovered.ok) throw new Error(`recover ${messageId} failed: ${recovered.error.message}`);
	expect(recovered.value).toMatchObject({ messageId, payload: { text } });
	const result = await control.submit({
		...identity(session, control),
		requestId,
		mode: "queue",
		payload: recovered.value.payload,
		recovery: { messageId, expectedRevision: control.getSnapshot().revision },
	});
	expect(result).toMatchObject({ ok: true });
}

interface SummaryStreamOptions {
	summary?: string;
	onModelCall?: (call: number) => AssistantMessage;
}

/** 工具调用历史：让 prepareCompaction 有可摘要内容，末端 usage 很低，先不触发压缩。 */
function toolHistory(manager: SessionManager) {
	let timestamp = 1;
	for (let index = 0; index < 3; index++) {
		manager.appendMessage({
			role: "user",
			timestamp: timestamp++,
			content: [{ type: "text", text: `history ${index} ${"y".repeat(4_000)}` }],
		});
		assistantHistory(manager, timestamp++, { totalTokens: 1_000, text: `history answer ${index}` });
	}
}

/** 摘要请求通过首条 system 消息区分（见 harness 导出）；命中时在真实摘要请求前停下。 */
function installSummaryStream(
	session: AgentSession,
	requests: unknown[][],
	summaryGate: { entered: Gate; release: Gate },
	options: SummaryStreamOptions = {},
) {
	let modelCalls = 0;
	session.agent.streamFunction = async (_model, context) => {
		requests.push(structuredClone(context.messages));
		if (isSummaryRequest(context)) {
			summaryGate.entered.resolve();
			await summaryGate.release.promise;
			return response(textTurn(options.summary ?? "## Summary\n- checkpoint"));
		}
		return response((options.onModelCall ?? (() => textTurn("done")))(++modelCalls));
	};
}

/**
 * 运行内触发：第一次请求返回工具调用，放行后第二次请求带越过阈值的 usage，
 * 由真实 `_handlePostAgentRun` 进入自动压缩。托管 auto fixture 复用同一形状。
 */
function installPostRunAutoStream(
	session: AgentSession,
	requests: unknown[][],
	summaryGate: { entered: Gate; release: Gate },
	log?: string[],
) {
	let modelCalls = 0;
	session.agent.streamFunction = async (_model, context) => {
		requests.push(structuredClone(context.messages));
		if (isSummaryRequest(context)) {
			summaryGate.entered.resolve();
			await summaryGate.release.promise;
			return response(textTurn("## Summary\n- auto"));
		}
		modelCalls++;
		log?.push(`model:${modelCalls}`);
		return response(
			modelCalls === 1
				? assistantTurn(
						[
							{
								type: "toolCall",
								id: "gate-1",
								name: "controlled_gate",
								arguments: {},
							},
						],
						"toolUse",
						MODEL_20K,
					)
				: textTurn("done", 19_000, MODEL_20K),
		);
	};
}

describe("real compaction entries (unmanaged calibration)", () => {
	it("[§6.5 compact-unmanaged-manual] real manual compaction reaches the summary gate and completes", async () => {
		const fixture = await sdkFixture({
			model: MODEL_20K,
			history: (manager) => compactionHistory(manager),
			settings: COMPACTION_SETTINGS,
			noDefaultStream: true,
		});
		const entered = gate(),
			release = gate();
		installSummaryStream(fixture.session, fixture.requests, { entered, release });
		const ends: Array<{ reason?: string; aborted?: boolean }> = [];
		fixture.session.subscribe((event) => {
			if (event.type === "compaction_end") ends.push(event);
		});

		const compaction = fixture.session.compact("manual focus");
		await withTimeout(entered.promise, 5_000, "manual compaction summary gate");
		expect(fixture.session.isCompacting).toBe(true);
		expect(fixture.requests).toHaveLength(1);
		release.resolve();
		const result = await withTimeout(compaction, 5_000, "manual compaction completes");
		expect(result.summary).toContain("Summary");
		expect(ends).toHaveLength(1);
		expect(ends[0]).toMatchObject({ reason: "manual", aborted: false });
		expect(fixture.session.sessionManager.getBranch().some((entry) => entry.type === "compaction")).toBe(
			true,
		);
	});

	it("[§6.5 compact-unmanaged-threshold] real threshold compaction reaches the summary gate and settles", async () => {
		const fixture = await sdkFixture({
			model: MODEL_20K,
			history: (manager) => compactionHistory(manager),
			settings: COMPACTION_SETTINGS,
			noDefaultStream: true,
		});
		const entered = gate(),
			release = gate();
		installSummaryStream(fixture.session, fixture.requests, { entered, release });
		const ends: Array<{ reason?: string; aborted?: boolean }> = [];
		fixture.session.subscribe((event) => {
			if (event.type === "compaction_end") ends.push(event);
		});

		const prompting = fixture.session.prompt("after threshold");
		await withTimeout(entered.promise, 5_000, "threshold compaction summary gate");
		release.resolve();
		await withTimeout(prompting, 5_000, "prompt after threshold");
		await withTimeout(fixture.session.waitForIdle(), 5_000, "idle after threshold");
		expect(ends).toContainEqual(expect.objectContaining({ reason: "threshold", aborted: false }));
		expect(fixture.requests).toHaveLength(2);
		expect(JSON.stringify(fixture.requests.at(-1))).toContain("after threshold");
	});

	it("[§6.5 compact-unmanaged-overflow] real overflow compaction reaches the summary gate and settles", async () => {
		const fixture = await sdkFixture({
			model: MODEL_20K,
			history: (manager) => compactionHistory(manager, { overflow: true }),
			settings: COMPACTION_SETTINGS,
			noDefaultStream: true,
		});
		const entered = gate(),
			release = gate();
		installSummaryStream(fixture.session, fixture.requests, { entered, release });
		const ends: Array<{ reason?: string; aborted?: boolean }> = [];
		fixture.session.subscribe((event) => {
			if (event.type === "compaction_end") ends.push(event);
		});

		const prompting = fixture.session.prompt("after overflow");
		await withTimeout(entered.promise, 5_000, "overflow compaction summary gate");
		release.resolve();
		await withTimeout(prompting, 5_000, "prompt after overflow");
		await withTimeout(fixture.session.waitForIdle(), 5_000, "idle after overflow");
		expect(ends).toContainEqual(expect.objectContaining({ reason: "overflow", aborted: false }));
		expect(JSON.stringify(fixture.requests.at(-1))).toContain("after overflow");
	});

	it("[§6.5 compact-unmanaged-post-run] post-run tool turn crossing the threshold compacts through the summary gate", async () => {
		const fixture = await sdkFixture({
			model: MODEL_20K,
			tools: [controlledGate],
			history: toolHistory,
			settings: COMPACTION_SETTINGS,
			noDefaultStream: true,
		});
		const entered = gate(),
			release = gate();
		const log: string[] = [];
		installPostRunAutoStream(fixture.session, fixture.requests, { entered, release }, log);
		const ends: Array<{ reason?: string; aborted?: boolean }> = [];
		fixture.session.subscribe((event) => {
			if (event.type === "compaction_end") ends.push(event);
		});

		const prompting = fixture.session.prompt("post-run tool turn");
		await withTimeout(entered.promise, 5_000, "post-run threshold summary gate");
		expect(fixture.session.isCompacting).toBe(true);
		release.resolve();
		await withTimeout(prompting, 5_000, "prompt after post-run compaction");
		await withTimeout(fixture.session.waitForIdle(), 5_000, "idle after post-run compaction");
		expect(log).toEqual(["model:1", "model:2"]);
		expect(ends).toContainEqual(expect.objectContaining({ reason: "threshold", aborted: false }));
	});

	it("[§6.5 summary-detection-calibration] the shared summary detector matches real normalized contexts", async () => {
		const fixture = await sdkFixture({
			model: MODEL_20K,
			history: (manager) => compactionHistory(manager),
			settings: COMPACTION_SETTINGS,
			noDefaultStream: true,
		});
		const contexts: TranscriptContext[] = [];
		const detections: boolean[] = [];
		const entered = gate(),
			release = gate();
		fixture.session.agent.streamFunction = async (_model, context) => {
			contexts.push(context);
			detections.push(isSummaryRequest(context));
			fixture.requests.push(structuredClone(context.messages));
			if (isSummaryRequest(context)) {
				entered.resolve();
				await release.promise;
				return response(textTurn("## Summary\n- calibration"));
			}
			return response(textTurn("calibrated", 19_000, MODEL_20K));
		};

		const prompting = fixture.session.prompt("calibration turn");
		await withTimeout(entered.promise, 5_000, "calibration summary gate");
		release.resolve();
		await withTimeout(prompting, 5_000, "prompt after calibration compaction");
		await withTimeout(fixture.session.waitForIdle(), 5_000, "idle after calibration");

		// 真实 fixture 的 normalized context 没有顶层 systemPrompt，系统提示只在 messages 里。
		const summaryIndex = contexts.findIndex((context) => isSummaryRequest(context));
		expect(summaryIndex).toBeGreaterThanOrEqual(0);
		const summaryContext = contexts[summaryIndex];
		if (!summaryContext) throw new Error("missing summary context in calibration fixture");
		expect(Object.hasOwn(summaryContext, "systemPrompt")).toBe(false);
		const summarySystem = summaryContext.messages.find(
			(message): message is SystemMessage => message.role === "system",
		);
		expect(messageText(summarySystem?.content ?? "")).toContain(SUMMARY_MARKER);
		expect(detections[summaryIndex]).toBe(true);
		for (const [index, context] of contexts.entries()) {
			if (index === summaryIndex) continue;
			expect(detections[index]).toBe(false);
			for (const system of context.messages.filter(
				(message): message is SystemMessage => message.role === "system",
			)) {
				expect(messageText(system.content)).not.toContain(SUMMARY_MARKER);
			}
		}
		expect(detections.filter(Boolean)).toHaveLength(1);
	});
});

describe("managed compaction modes", () => {
	it("[§6.5 compact-manual] real manual compaction rejects queue/steer/interrupt and preserves the payload", async () => {
		const fixture = await sdkFixture({
			model: MODEL_20K,
			history: (manager) => compactionHistory(manager),
			settings: COMPACTION_SETTINGS,
			noDefaultStream: true,
		});
		const control = requireControl(fixture.session);
		const entered = gate(),
			release = gate();
		installSummaryStream(fixture.session, fixture.requests, { entered, release });

		const compaction = fixture.session.compact("managed manual");
		await withTimeout(entered.promise, 5_000, "managed manual compaction summary gate");
		const payload = {
			text: "during manual compaction",
			draft: {
				text: "draft",
				attachments: ["a.ts"],
				quotes: ["quote"],
				slashCommand: null,
			},
		};
		for (const mode of ["queue", "steer", "interrupt"] as const) {
			expect(
				await control.submit({
					...identity(fixture.session, control),
					requestId: `manual-${mode}`,
					mode,
					payload,
				}),
			).toMatchObject({ ok: false, error: { code: "compacting" } });
		}
		release.resolve();
		await withTimeout(compaction, 5_000, "managed manual compaction completes");

		const accepted = await control.submit({
			...identity(fixture.session, control),
			requestId: "manual-after",
			mode: "queue",
			payload,
		});
		expect(accepted).toMatchObject({ ok: true, value: { disposition: "started" } });
		await control.waitForIdle();
		expect(JSON.stringify(fixture.requests.at(-1))).toContain("during manual compaction");
	});

	async function autoCompactionFixture() {
		const toolEntered = gate(),
			releaseTool = gate();
		const tool: ToolDefinition = {
			...controlledGate,
			execute: async () => {
				toolEntered.resolve();
				await releaseTool.promise;
				return { content: [{ type: "text", text: "ok" }], details: {} };
			},
		};
		const fixture = await sdkFixture({
			model: MODEL_20K,
			tools: [tool],
			settings: COMPACTION_SETTINGS,
			noDefaultStream: true,
			history: toolHistory,
		});
		const entered = gate(),
			release = gate();
		const log: string[] = [];
		installPostRunAutoStream(fixture.session, fixture.requests, { entered, release }, log);
		fixture.session.subscribe((event) => {
			if (event.type === "message_start" && event.message.role === "user")
				log.push(`user:${messageText(event.message.content)}`);
		});
		const control = requireControl(fixture.session);
		await control.submit({
			...identity(fixture.session, control),
			requestId: "auto-run",
			mode: "queue",
			payload: { text: "auto-run" },
		});
		await withTimeout(toolEntered.promise, 5_000, "auto compaction tool entered");
		releaseTool.resolve();
		await withTimeout(entered.promise, 5_000, "auto compaction summary gate");
		expect(fixture.session.isCompacting).toBe(true);
		return { fixture, control, log, entered, release };
	}

	it.each(["queue", "steer"] as const)(
		"[§6.5 compact-auto-%s] auto compaction accepts the mode and delivers it exactly once afterwards",
		async (mode) => {
			const { fixture, control, log, release } = await autoCompactionFixture();
			const ack = await control.submit({
				...identity(fixture.session, control),
				requestId: `auto-${mode}`,
				mode,
				payload: { text: `auto-${mode}` },
			});
			expect(ack).toMatchObject({ ok: true, value: { disposition: "queued" } });
			release.resolve();
			await control.waitForIdle();
			expect(log.filter((entry) => entry === `user:auto-${mode}`)).toHaveLength(1);
			expect(control.getSnapshot().items).toEqual([]);
		},
	);

	it("[§6.5 compact-auto-interrupt] auto compaction interrupt stops the summary, holds the old queue and delivers once", async () => {
		const { fixture, control, log, release } = await autoCompactionFixture();
		const ends: Array<{ reason?: string; aborted?: boolean }> = [];
		fixture.session.subscribe((event) => {
			if (event.type === "compaction_end") ends.push(event);
		});
		const ack = await control.submit({
			...identity(fixture.session, control),
			requestId: "auto-interrupt",
			mode: "interrupt",
			payload: { text: "auto-interrupt" },
		});
		expect(ack).toMatchObject({ ok: true, value: { disposition: "interrupting" } });
		release.resolve();
		await control.waitForIdle();
		expect(log.filter((entry) => entry === "user:auto-interrupt")).toHaveLength(1);
		expect(ends).toContainEqual(expect.objectContaining({ aborted: true }));
		expect(control.getSnapshot().items).toEqual([]);
	});
});

/**
 * P1-6-S3：真实宿主请求策略（`setCompactionPolicy`）与本地 MessageControl 的双暂停协调。
 *
 * 宿主的 threshold/overflow 检查位于下一请求前；本地控制器仍独占用户消息的 held/recovering
 * 与调度。压缩成功由请求继续释放；失败类结果必须由控制器持有并等待显式 recover，
 * 不得在 SDK 保留队列或控制器 kick 中产生第二份自动重试。
 */

/**
 * §19.8：请求前自动压缩（`_prepareRun` → `_checkCompaction` → `_runAutoCompaction`）的受理 ACK。
 *
 * 这里只验证真实阈值/溢出 start（不手改 compacting 标志、不 mock 控制器）：当摘要 gate 尚未释放时，
 * 首笔用户输入必须已经拿到 queued ACK；随后 queue/steer/interrupt 仍按既有容量与调度，最终每条用户
 * marker 只 commit 一次。受理后停掉运行或摘要迟到，都不得复活旧输入。
 */
describe("pre-prompt auto compaction acknowledgement (§19.8)", () => {
	async function prePromptCase(options: {
		overflow?: boolean;
		extensions?: ExtensionFactory[];
		settings?: typeof COMPACTION_SETTINGS;
	}) {
		const fixture = await sdkFixture({
			model: MODEL_20K,
			history: (manager) => compactionHistory(manager, { overflow: options.overflow }),
			settings: options.settings ?? COMPACTION_SETTINGS,
			noDefaultStream: true,
			...(options.extensions ? { extensions: options.extensions } : {}),
		});
		const entered = gate(),
			release = gate();
		let summaryCalls = 0;
		const userStarts: string[] = [];
		const ends: Array<{ reason?: string; aborted?: boolean }> = [];
		fixture.session.subscribe((event) => {
			if (event.type === "message_start" && event.message.role === "user")
				userStarts.push(messageText(event.message.content));
			if (event.type === "compaction_end") ends.push(event);
		});
		fixture.session.agent.streamFunction = async (_model, context) => {
			fixture.requests.push(structuredClone(context.messages));
			if (isSummaryRequest(context)) {
				summaryCalls++;
				entered.resolve();
				await release.promise;
				return response(textTurn("## Summary\n- preprompt", 100, MODEL_20K));
			}
			return response(textTurn("done", 100, MODEL_20K));
		};
		// SDK 1.5.1 的扩展 runner 默认把 `before_agent_start` handler 抛错交给宿主 error sink 后继续运行。
		// 这里安装真实的 `bindExtensions({onError})` sink 并向上抛出，让 hook 错误真正进入 `_prepareRun`；
		// 不伪造 transport/摘要失败，也不改 SDK 的压缩入口。
		if (options.extensions?.length) {
			await fixture.session.bindExtensions({
				onError: (error) => {
					throw new Error(error.error);
				},
			});
		}
		const control = requireControl(fixture.session);
		const receipts: Array<{ messageId: string; requestId: string; status: string; error?: string }> = [];
		control.subscribe((update) => {
			if (update.receipt) receipts.push(update.receipt);
		});
		return {
			fixture,
			control,
			entered,
			release,
			userStarts,
			ends,
			receipts,
			summaryCalls: () => summaryCalls,
		};
	}

	it("[§19.8 ack-threshold-gate] threshold compaction ACKs the first input before the summary gate and commits each item once", async () => {
		const { fixture, control, entered, release, userStarts, ends, receipts, summaryCalls } =
			await prePromptCase({});
		const first = submit(fixture.session, control, "ack-first");
		await withTimeout(entered.promise, 5_000, "pre-prompt threshold summary gate");
		expect(fixture.session.isCompacting).toBe(true);

		// RED 契约：摘要 gate 未释放时首笔已被受理，而不是继续占着发送锁。
		const ack = await withTimeout(first, 2_000, "first queued ACK while the summary gate is held");
		expect(ack).toMatchObject({
			ok: true,
			value: { requestId: "ack-first", messageId: "ack-first", disposition: "queued" },
		});
		expect(countUserText(fixture.session, "ack-first")).toBe(0);
		expect(control.getSnapshot()).toMatchObject({
			phase: "compacting",
			items: [expect.objectContaining({ messageId: "ack-first", state: "queued" })],
		});

		// 同 requestId 重放复用稳定结果；冲突载荷仍拒绝；都不新增摘要。
		expect(
			await control.submit({
				...identity(fixture.session, control),
				requestId: "ack-first",
				mode: "queue",
				payload: { text: "ack-first" },
			}),
		).toEqual(ack);
		expect(
			await control.submit({
				...identity(fixture.session, control),
				requestId: "ack-first",
				mode: "queue",
				payload: { text: "ack-conflict" },
			}),
		).toMatchObject({ ok: false, error: { code: "request_id_conflict" } });
		expect(summaryCalls()).toBe(1);

		// 首笔仍占用自己的 queue 槽；steer/queue 遵循既有容量与调度边界。
		expect(await submit(fixture.session, control, "ack-steer", "steer")).toMatchObject({
			ok: true,
			value: { disposition: "queued" },
		});
		expect(await submit(fixture.session, control, "ack-queue", "queue")).toMatchObject({
			ok: true,
			value: { disposition: "queued" },
		});
		expect(countUserText(fixture.session, "ack-first")).toBe(0);

		release.resolve();
		await control.waitForIdle();
		expect(ends).toContainEqual(expect.objectContaining({ reason: "threshold", aborted: false }));
		expect(userStarts).toEqual(["ack-first", "ack-steer", "ack-queue"]);
		for (const id of ["ack-first", "ack-steer", "ack-queue"]) {
			expect(countUserText(fixture.session, id)).toBe(1);
			expect(
				receipts.filter((receipt) => receipt.messageId === id && receipt.status === "committed"),
			).toHaveLength(1);
		}
		expect(summaryCalls()).toBe(1);
		expect(control.getSnapshot()).toMatchObject({ phase: "idle", autoDispatchPaused: false, items: [] });
		// 既有的模型请求边界（实测）：gate 期间已 prepared 的 steer 与首笔同处启动请求；
		// queue 在后续请求交付。不人为拆成三次请求。
		const requestTexts = fixture.requests.map((messages) => JSON.stringify(messages));
		expect(requestTexts.findIndex((text) => text.includes(SUMMARY_MARKER))).toBe(0);
		const firstIndex = requestTexts.findIndex((text) => text.includes("ack-first"));
		const steerIndex = requestTexts.findIndex((text) => text.includes("ack-steer"));
		const queueIndex = requestTexts.findIndex((text) => text.includes("ack-queue"));
		expect(firstIndex).toBe(1);
		expect(steerIndex).toBe(firstIndex);
		expect(queueIndex).toBe(firstIndex + 1);
		expect(requestTexts[1]).not.toContain("ack-queue");
	});

	it("[§19.8 ack-overflow-gate] overflow compaction also ACKs the first input before the gate and commits it once", async () => {
		const { fixture, control, entered, release, userStarts, ends } = await prePromptCase({
			overflow: true,
		});
		const first = submit(fixture.session, control, "ack-overflow");
		await withTimeout(entered.promise, 5_000, "pre-prompt overflow summary gate");
		expect(fixture.session.isCompacting).toBe(true);
		const ack = await withTimeout(first, 2_000, "overflow queued ACK while the summary gate is held");
		expect(ack).toMatchObject({ ok: true, value: { messageId: "ack-overflow", disposition: "queued" } });
		expect(countUserText(fixture.session, "ack-overflow")).toBe(0);
		release.resolve();
		await control.waitForIdle();
		expect(ends).toContainEqual(expect.objectContaining({ reason: "overflow", aborted: false }));
		expect(userStarts.filter((text) => text.includes("ack-overflow"))).toHaveLength(1);
		expect(countUserText(fixture.session, "ack-overflow")).toBe(1);
		expect(control.getSnapshot()).toMatchObject({ phase: "idle", items: [] });
	});

	it("[§19.8 ack-interrupt-gate] interrupt cancels the gated summary, keeps the first accepted input held and delivers the new input once", async () => {
		const { fixture, control, entered, release, userStarts, ends } = await prePromptCase({});
		const first = submit(fixture.session, control, "ack-old");
		await withTimeout(entered.promise, 5_000, "pre-prompt interrupt summary gate");
		const ack = await withTimeout(first, 2_000, "old input queued ACK before interrupt");
		expect(ack).toMatchObject({ ok: true, value: { messageId: "ack-old", disposition: "queued" } });
		const interrupted = await submit(fixture.session, control, "ack-interrupt", "interrupt");
		expect(interrupted).toMatchObject({ ok: true, value: { disposition: "interrupting" } });
		release.resolve();
		await control.waitForIdle();
		expect(ends).toContainEqual(expect.objectContaining({ aborted: true }));
		expect(countUserText(fixture.session, "ack-old")).toBe(0);
		expect(countUserText(fixture.session, "ack-interrupt")).toBe(1);
		expect(userStarts.filter((text) => text.includes("ack-interrupt"))).toHaveLength(1);
		// interrupt 目标自己提交后释放的是它自己的 operation pause；旧输入仍由 held 持有。
		expect(control.getSnapshot()).toMatchObject({
			autoDispatchPaused: false,
			items: [expect.objectContaining({ messageId: "ack-old", state: "held" })],
		});
		// 迟到摘要结果不复活旧输入。
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(countUserText(fixture.session, "ack-old")).toBe(0);
		// 旧载荷只能显式恢复，且只提交一次。
		await recoverAndResubmit(fixture.session, control, "ack-old", "ack-old", "ack-old-resend");
		await control.waitForIdle();
		expect(countUserText(fixture.session, "ack-old")).toBe(1);
		expect(countUserText(fixture.session, "ack-interrupt")).toBe(1);
		expect(control.getSnapshot()).toMatchObject({ phase: "idle", items: [] });
	});

	it("[§19.8 ack-sync-stop] a synchronous stop during the compaction publication never returns a queued ACK", async () => {
		const { fixture, control, release } = await prePromptCase({});
		const identity0 = identity(fixture.session, control);
		let armed = true;
		let stopResult: unknown;
		control.subscribe((update) => {
			if (!armed || update.snapshot.phase !== "compacting") return;
			armed = false;
			stopResult = control.stop({ ...identity0, requestId: "ack-sync-stop-op" });
		});
		const first = submit(fixture.session, control, "ack-sync-stop");
		const ack = await withTimeout(first, 5_000, "stop during the compaction publication settles");
		expect(stopResult).toMatchObject({ ok: true });
		expect(ack).toMatchObject({ ok: false, error: { code: "preflight_failed" } });
		expect(countUserText(fixture.session, "ack-sync-stop")).toBe(0);
		release.resolve();
		await control.waitForIdle();
		expect(control.getSnapshot()).toMatchObject({
			phase: "idle",
			autoDispatchPaused: true,
			items: [expect.objectContaining({ messageId: "ack-sync-stop", state: "held" })],
		});
	});

	it("[§19.8 ack-sync-dispose] a synchronous dispose during the compaction publication never returns a queued ACK", async () => {
		const { fixture, control, release } = await prePromptCase({});
		let armed = true;
		control.subscribe((update) => {
			if (!armed || update.snapshot.phase !== "compacting") return;
			armed = false;
			control.dispose();
		});
		const first = submit(fixture.session, control, "ack-sync-dispose");
		const ack = await withTimeout(first, 5_000, "dispose during the compaction publication settles");
		expect(ack).toMatchObject({ ok: false, error: { code: "not_found" } });
		expect(armed).toBe(false);
		expect(countUserText(fixture.session, "ack-sync-dispose")).toBe(0);
		release.resolve();
		await withTimeout(control.waitForIdle(), 5_000, "session settles after the dispose publication");
		expect(control.getSnapshot()).toMatchObject({ items: [] });
	});

	it("[§19.8 ack-after-stop] a stop after the queued ACK holds the input and a late summary never revives it", async () => {
		const { fixture, control, entered, release } = await prePromptCase({});
		const first = submit(fixture.session, control, "ack-late");
		await withTimeout(entered.promise, 5_000, "late-stop summary gate");
		const ack = await withTimeout(first, 2_000, "queued ACK before stop");
		expect(ack).toMatchObject({ ok: true, value: { messageId: "ack-late", disposition: "queued" } });
		expect(
			control.stop({ ...identity(fixture.session, control), requestId: "ack-late-stop-op" }),
		).toMatchObject({ ok: true });
		release.resolve();
		await control.waitForIdle();
		expect(countUserText(fixture.session, "ack-late")).toBe(0);
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(countUserText(fixture.session, "ack-late")).toBe(0);
		expect(control.getSnapshot()).toMatchObject({
			autoDispatchPaused: true,
			items: [expect.objectContaining({ messageId: "ack-late", state: "held" })],
		});
		await recoverAndResubmit(fixture.session, control, "ack-late", "ack-late", "ack-late-resend");
		await control.waitForIdle();
		expect(countUserText(fixture.session, "ack-late")).toBe(1);
		expect(control.getSnapshot()).toMatchObject({ phase: "idle", items: [] });
	});

	it("[§19.8 ack-prepare-failure] a real before_agent_start failure after compaction keeps the queued ACK, holds once and recovers the full payload", async () => {
		let failOnce = true;
		const extension: ExtensionFactory = (pi) => {
			pi.on("before_agent_start", async () => {
				if (!failOnce) return;
				failOnce = false;
				throw new Error("prepare boom after compaction");
			});
		};
		const payload: MessagePayload = {
			text: "ack-fail 完整草稿",
			images: [{ data: PNG_1X1, mimeType: "image/png" }],
			draft: {
				text: "ack-fail 完整草稿",
				attachments: ["file:ack-19.8.md"],
				quotes: ["quote:19.8"],
				slashCommand: null,
				imageNames: ["ack-19.8.png"],
			},
		};
		const { fixture, control, entered, release, receipts } = await prePromptCase({
			extensions: [extension],
			settings: IMAGE_SETTINGS,
		});
		const first = submit(fixture.session, control, "ack-fail", "queue", payload);
		await withTimeout(entered.promise, 5_000, "prepare-failure summary gate");
		const ack = await withTimeout(first, 2_000, "queued ACK before the preparation failure");
		expect(ack).toMatchObject({ ok: true, value: { messageId: "ack-fail", disposition: "queued" } });
		release.resolve();
		await waitForCondition(
			() =>
				control.getSnapshot().items.some((item) => item.messageId === "ack-fail" && item.state === "held"),
			5_000,
			"failed preparation holds the input",
		);
		await withTimeout(control.waitForIdle(), 5_000, "failed preparation settles");
		expect(countUserText(fixture.session, payload.text)).toBe(0);
		expect(countUserImages(fixture.session, PNG_1X1)).toBe(0);
		expect(receipts).toContainEqual(
			expect.objectContaining({
				messageId: "ack-fail",
				requestId: "ack-fail",
				status: "failed",
				error: "prepare boom after compaction",
			}),
		);
		const recovered = control.recover({
			...identity(fixture.session, control),
			requestId: "ack-fail-recover",
			messageId: "ack-fail",
			expectedRevision: control.getSnapshot().revision,
		});
		if (!recovered.ok) throw new Error(`recover ack-fail failed: ${recovered.error.message}`);
		expect(recovered.value).toMatchObject({ messageId: "ack-fail", payload });
		const resend = await control.submit({
			...identity(fixture.session, control),
			requestId: "ack-fail-resend",
			mode: "queue",
			payload: recovered.value.payload,
			recovery: { messageId: "ack-fail", expectedRevision: control.getSnapshot().revision },
		});
		expect(resend).toMatchObject({ ok: true, value: { messageId: "ack-fail" } });
		await control.waitForIdle();
		expect(countUserText(fixture.session, payload.text)).toBe(1);
		expect(countUserImages(fixture.session, PNG_1X1)).toBe(1);
		expect(control.getSnapshot()).toMatchObject({ phase: "idle", items: [] });
	});
});
