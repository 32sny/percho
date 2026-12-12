import type {
	SessionEvent,
	SessionEventEnvelope,
	SessionMeta,
	TaskNotificationTarget,
} from "@percho/shared";
import { describe, expect, it } from "vitest";
import { TaskNotificationObserver } from "./task-notification-observer";

/** 只喂判定用得到的字段，其余按 SessionEvent 断言跳过 */
const event = (shape: Record<string, unknown>) => shape as unknown as SessionEvent;
const envelope = (sessionId: string, e: SessionEvent): SessionEventEnvelope => ({ sessionId, event: e });
const meta = (overrides: Partial<SessionMeta> = {}): SessionMeta =>
	({ sessionId: "s1", cwd: "/tmp", sessionFile: "/tmp/s1.jsonl", ...overrides }) as SessionMeta;

const start = () => event({ type: "agent_start" });
const assistantTurn = (stopReason: string) =>
	event({ type: "turn_end", message: { role: "assistant", stopReason } });
const end = (willRetry: boolean) => event({ type: "agent_end", willRetry, messages: [] });
const settled = (aborted = false) => event({ type: "agent_settled", aborted });

interface Sent {
	kind: "completed" | "failed";
	target: TaskNotificationTarget;
	valid: () => boolean;
}

/** 观察器在 agent_settled 里走 async 链（ready → 再查开关/前后台 → send），要放行微任务与定时器 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(
	options: { enabled?: () => boolean; background?: () => boolean; ready?: () => Promise<void> } = {},
) {
	const sends: Sent[] = [];
	const observer = new TaskNotificationObserver({
		enabled: options.enabled ?? (() => true),
		background: options.background ?? (() => true),
		ready: options.ready ?? (() => Promise.resolve()),
		send: (kind, target, valid) => {
			sends.push({ kind, target, valid });
			return Promise.resolve("submitted");
		},
	});
	return { observer, sends };
}

/** 完整跑完一轮：agent_start → 正常收尾 → agent_settled */
async function runCompleted(
	observer: TaskNotificationObserver,
	getMeta: () => SessionMeta | undefined = () => meta(),
	sessionId = "s1",
) {
	for (const e of [start(), assistantTurn("stop"), end(false), settled()])
		observer.observe(envelope(sessionId, e), getMeta);
	await flush();
}

describe("TaskNotificationObserver", () => {
	it("窗口在前台时不打扰用户", async () => {
		const { observer, sends } = setup({ background: () => false });
		await runCompleted(observer);
		expect(sends).toHaveLength(0);
	});

	it("最小化/失焦时跑完 → 发 completed，目标带会话文件", async () => {
		const { observer, sends } = setup();
		await runCompleted(observer);
		expect(sends).toHaveLength(1);
		const [sent] = sends; // 上一条断言已保证长度
		expect(sent!.kind).toBe("completed");
		expect(sent!.target).toEqual({ sessionId: "s1", sessionFile: "/tmp/s1.jsonl" });
	});

	it("通知开关关掉时不发", async () => {
		const { observer, sends } = setup({ enabled: () => false });
		await runCompleted(observer);
		expect(sends).toHaveLength(0);
	});

	it("失败的任务发 failed", async () => {
		const { observer, sends } = setup();
		for (const e of [
			start(),
			event({ type: "turn_end", message: { role: "assistant", stopReason: "error", errorMessage: "boom" } }),
			end(false),
			settled(),
		])
			observer.observe(envelope("s1", e), () => meta());
		await flush();
		expect(sends.map((s) => s.kind)).toEqual(["failed"]);
	});

	it("用户主动中止不发", async () => {
		const { observer, sends } = setup();
		for (const e of [start(), assistantTurn("aborted"), end(false), settled(true)])
			observer.observe(envelope("s1", e), () => meta());
		await flush();
		expect(sends).toHaveLength(0);
	});

	it("只读会话不发", async () => {
		const { observer, sends } = setup();
		await runCompleted(observer, () => meta({ readOnly: true }));
		expect(sends).toHaveLength(0);
	});

	it("偏好还没读回来时用户关掉开关 → 到点也不发", async () => {
		let resolveReady: () => void = () => {};
		const ready = new Promise<void>((resolve) => {
			resolveReady = resolve;
		});
		let enabled = true;
		const { observer, sends } = setup({ enabled: () => enabled, ready: () => ready });
		await runCompleted(observer);
		expect(sends).toHaveLength(0);
		enabled = false;
		resolveReady();
		await flush();
		expect(sends).toHaveLength(0);
	});

	it("会话卸载后点击仍然有效（凭会话文件重开），删除后失效", async () => {
		const { observer, sends } = setup();
		await runCompleted(observer);
		const { valid } = sends[0]!; // 上面刚断言过有且只有一条
		expect(valid()).toBe(true);
		// 热会话被 GC 卸载：运行态清掉，但点击目标还能靠会话文件重开
		observer.unload("s1");
		expect(valid()).toBe(true);
		// 会话被真正删除：在途 run 的点击必须立刻作废
		observer.delete("s1");
		expect(valid()).toBe(false);
	});

	it("同一会话重新起跑后，上一轮通知的点击不会串到新一轮", async () => {
		const { observer, sends } = setup();
		await runCompleted(observer);
		const first = sends[0]!;
		await runCompleted(observer);
		expect(sends).toHaveLength(2);
		expect(first.valid()).toBe(false);
		expect(sends[1]!.valid()).toBe(true);
	});

	it("stop 之后既不发也不再记状态", async () => {
		const { observer, sends } = setup();
		observer.stop();
		await runCompleted(observer);
		expect(sends).toHaveLength(0);
	});
});
