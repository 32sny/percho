import type { TaskNotificationClick } from "@percho/shared";
import { getPi } from "../api";
import { currentUserIntentToken } from "./session-navigation";
import { useSessionsStore } from "./sessions";
import { pushToast } from "./toasts";

/**
 * 系统通知点击 → 切回对应会话。
 * 装在工作台启动后，不受任何单个会话历史 ACK 门控（通知可能在会话还没加载时就被点）。
 */
export function initTaskNotificationNavigation() {
	// 上报就绪前用户自己导航过：那条「暂存的点击」就不该再抢焦点
	const intentAtReady = currentUserIntentToken();
	let disposed = false;
	const unavailable = () => pushToast("warning", "notifications.targetUnavailable");

	const open = async ({ target, queued }: TaskNotificationClick) => {
		if (queued && currentUserIntentToken() !== intentAtReady) return;
		if (!target) {
			unavailable();
			return;
		}
		// 还开着就直接切（最常见路径，不碰磁盘）
		if (useSessionsStore.getState().sessions.some((meta) => meta.sessionId === target.sessionId)) {
			useSessionsStore.getState().switchSession(target.sessionId);
			return;
		}
		// 已被卸载：按会话文件重开；文件没了就只能提示不可用
		if (!target.sessionFile) {
			unavailable();
			return;
		}
		const result = await useSessionsStore
			.getState()
			.openFromHistory(target.sessionFile, (meta) => meta.sessionId === target.sessionId);
		if (result.ok && result.meta.sessionId !== target.sessionId && !disposed) unavailable();
	};

	const unsubscribe = getPi().onTaskNotificationClick((click) => {
		void open(click).catch(() => {
			if (!disposed) unavailable();
		});
	});
	void getPi()
		.setTaskNotificationNavigationReady({ ready: true })
		.catch(() => {});
	return () => {
		disposed = true;
		unsubscribe();
		void getPi()
			.setTaskNotificationNavigationReady({ ready: false })
			.catch(() => {});
	};
}
