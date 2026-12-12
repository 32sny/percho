import {
	reduceTaskRun,
	type SessionEventEnvelope,
	type SessionMeta,
	type TaskNotificationTarget,
	type TaskRunState,
} from "@percho/shared";

interface Ports {
	enabled(): boolean;
	background(): boolean;
	ready(): Promise<void>;
	send(kind: "completed" | "failed", target: TaskNotificationTarget, valid: () => boolean): Promise<unknown>;
}
interface Run {
	state: TaskRunState;
	/** 会话删除标记：删除时换掉这个对象，跑在途中的那次任务就再也发不出通知 */
	marker: object;
}

/**
 * 主进程侧的按会话观测器：只留「这一轮跑到哪了」，不缓存消息与历史。
 * 通知判定发生在 agent_settled，此时才去查会话元信息（避免每轮都查）。
 */
export class TaskNotificationObserver {
	private runs = new Map<string, Run>();
	private deletions = new Map<string, object>();
	private stopped = false;
	constructor(private readonly ports: Ports) {}

	observe(payload: SessionEventEnvelope, getMeta: () => SessionMeta | undefined) {
		if (this.stopped) return;
		const key = payload.sessionId;
		const run = this.runs.get(key);
		const next = reduceTaskRun(run?.state, payload.event);
		if (!run) {
			if (!next.state) return;
			// 每次 run 领一个新标记：删会话时把标记摘掉，在途 run 的 valid() 立刻失效
			const marker = {};
			this.deletions.set(key, marker);
			this.runs.set(key, { state: next.state, marker });
			return;
		}
		if (next.state) {
			run.state = next.state;
			return;
		}
		this.runs.delete(key);
		if (!next.outcome || !this.ports.enabled() || !this.ports.background()) return;
		const outcome = next.outcome;
		const marker = run.marker;
		const valid = () => !this.stopped && this.deletions.get(key) === marker;
		void this.ports
			.ready()
			.then(() => {
				if (!valid() || !this.ports.enabled() || !this.ports.background()) return;
				const meta = getMeta();
				const target =
					meta && !meta.readOnly ? { sessionId: meta.sessionId, sessionFile: meta.sessionFile } : undefined;
				if (target) return this.ports.send(outcome, target, valid);
			})
			.catch(() => {
				/* 通知失败不能影响 SDK 事件投递 */
			});
	}

	/** 会话被卸载（关窗/GC）：只清运行态，点击目标仍可凭会话文件重开 */
	unload(sessionId: string) {
		this.runs.delete(sessionId);
	}

	delete(sessionId: string) {
		this.runs.delete(sessionId);
		this.deletions.delete(sessionId);
	}

	stop() {
		this.stopped = true;
		this.runs.clear();
		this.deletions.clear();
	}
}
