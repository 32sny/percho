import { describe, expect, it } from "vitest";
import type { SessionEvent } from "./session";
import { reduceTaskRun, type TaskRunState } from "./task-notifications";

/** 只喂判定用得到的字段，其余按 SessionEvent 断言跳过 */
const event = (shape: Record<string, unknown>) => shape as unknown as SessionEvent;

const start = () => event({ type: "agent_start" });
const assistantTurn = (stopReason: string, errorMessage?: string) =>
	event({
		type: "turn_end",
		message: { role: "assistant", stopReason, ...(errorMessage ? { errorMessage } : {}) },
	});
const end = (willRetry: boolean) => event({ type: "agent_end", willRetry, messages: [] });
const settled = (aborted = false) => event({ type: "agent_settled", aborted });
const pause = (paused: boolean) =>
	event({ type: "compaction_pause", pause: paused ? { reason: "x" } : null });

/** 把一串事件喂进 reducer，返回最后一次的结论 */
function run(events: SessionEvent[]) {
	let state: TaskRunState | undefined;
	let outcome: "completed" | "failed" | undefined;
	for (const e of events) {
		const next = reduceTaskRun(state, e);
		state = next.state;
		if (next.outcome) outcome = next.outcome;
	}
	return { state, outcome };
}

describe("reduceTaskRun", () => {
	it("正常跑完一轮 → completed", () => {
		expect(run([start(), assistantTurn("stop"), end(false), settled()]).outcome).toBe("completed");
	});

	it("长度截断算异步完（length）→ completed", () => {
		expect(run([start(), assistantTurn("length"), end(false), settled()]).outcome).toBe("completed");
	});

	it("自动重试中途不结算，重试成功仍报 completed", () => {
		const retried = run([start(), assistantTurn("error", "503"), end(true)]);
		expect(retried.outcome).toBeUndefined();
		expect(retried.state?.ended).toBe(false);
		const resumed = run([
			start(),
			assistantTurn("error", "503"),
			end(true),
			start(),
			assistantTurn("stop"),
			end(false),
			settled(),
		]);
		expect(resumed.outcome).toBe("completed");
	});

	it("最终 LLM 错误 → failed", () => {
		expect(run([start(), assistantTurn("error", "boom"), end(false), settled()]).outcome).toBe("failed");
	});

	it("用户中止不通知", () => {
		expect(run([start(), assistantTurn("aborted"), end(false), settled(true)]).outcome).toBeUndefined();
	});

	it("压缩暂停不通知，解锁跑完后仍报 completed", () => {
		expect(run([start(), pause(true), settled()]).outcome).toBeUndefined();
		expect(
			run([start(), pause(true), pause(false), assistantTurn("stop"), end(false), settled()]).outcome,
		).toBe("completed");
	});

	it("流保护触发一律报失败", () => {
		expect(
			run([start(), assistantTurn("stop"), end(false), event({ type: "stream_guard_tripped" }), settled()])
				.outcome,
		).toBe("failed");
	});

	it("没有起跑过的会话收到 agent_settled 不产生通知", () => {
		expect(run([settled()]).outcome).toBeUndefined();
	});
});
