import type { SessionEvent } from "./session";
import { readLegacyCompactionPause } from "./session";
import { isLlmErrorRound } from "./transcript/llm-errors";

/** 固定文案：系统通知只显示这两句话，绝不带会话标题或正文（对话内容可能含敏感信息） */
export const TASK_NOTIFICATION_COPY: Record<"zh" | "en", Record<"completed" | "failed" | "test", string>> = {
	zh: { completed: "任务已完成", failed: "任务失败", test: "这是一条测试通知" },
	en: { completed: "Task completed", failed: "Task failed", test: "This is a test notification" },
};
export type NotificationLanguage = keyof typeof TASK_NOTIFICATION_COPY;
/** submitted = 已交给系统（是否真显示取决于通知权限与勿扰），不等于用户看到了 */
export type NotificationSendResult = "submitted" | "unsupported" | "failed";

/** 点击通知要回到的位置；sessionFile 让已被 GC 卸载的会话也能按文件重开 */
export interface TaskNotificationTarget {
	sessionId: string;
	sessionFile?: string;
}
export interface TaskNotificationClick {
	target: TaskNotificationTarget | null;
	queued: boolean;
}

/** 单次任务的观测态：只存布尔/枚举，不留消息与历史 */
export interface TaskRunState {
	result?: "completed" | "failed";
	ended: boolean;
	paused: boolean;
	guardFailed: boolean;
}

/**
 * 一次任务的结束判定：agent_start 起到 agent_settled 止算一个整体，
 * 中间的重试（willRetry）、压缩暂停、流保护都在这段里归并，避免重试轮误报「已完成」。
 */
export function reduceTaskRun(
	state: TaskRunState | undefined,
	event: SessionEvent,
): { state?: TaskRunState; outcome?: "completed" | "failed" } {
	if (event.type === "agent_start")
		return {
			state: state
				? { ...state, result: undefined, ended: false }
				: { ended: false, paused: false, guardFailed: false },
		};
	if (!state) return {};
	if (event.type === "turn_end" && event.message.role === "assistant") {
		const message = event.message;
		const result = isLlmErrorRound(message)
			? "failed"
			: message.stopReason === "stop" || message.stopReason === "length"
				? "completed"
				: undefined;
		return { state: { ...state, result } };
	}
	if (event.type === "agent_end")
		return {
			state: { ...state, ended: !event.willRetry, ...(event.willRetry ? { result: undefined } : {}) },
		};
	// 压缩暂停（仅旧事件）：用户不发新消息就不解锁，这不是「跑完」，不能通知
	if (event.type === "compaction_pause")
		return { state: { ...state, paused: readLegacyCompactionPause(event.pause) !== null } };
	// 流保护触发：宁可报失败，也不要让用户以为任务跑完了
	if (event.type === "stream_guard_tripped") return { state: { ...state, guardFailed: true } };
	if (event.type === "agent_settled")
		return {
			outcome: state.guardFailed
				? "failed"
				: event.aborted || state.paused
					? undefined
					: state.result === "failed"
						? "failed"
						: state.ended
							? state.result
							: undefined,
		};
	return { state };
}
