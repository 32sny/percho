import { existsSync } from "node:fs";
import { createLogger } from "@percho/backend";
import {
	IpcChannels,
	type SessionEventEnvelope,
	type SessionMeta,
	type TaskNotificationClick,
	type TaskNotificationTarget,
} from "@percho/shared";
import { app, BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { nativeNotifications } from "./native-notifications";
import { TaskNotificationObserver } from "./task-notification-observer";

const log = createLogger("notifications");

/** 还活着的窗口：退出流程里窗口会先销毁，这时点通知不该再动窗口 */
const getWindow = () =>
	BrowserWindow.getAllWindows().find((window) => !window.isDestroyed() && !window.webContents.isDestroyed());

/** 只暂存「等渲染端就绪」的那一次点击，绝不暂存任务结果 */
export class TaskNotificationNavigation {
	private ready = false;
	private pending?: { target: TaskNotificationTarget; valid: () => boolean };
	constructor(
		private readonly restore: () => void,
		private readonly deliver: (click: TaskNotificationClick) => void,
	) {}
	click(target: TaskNotificationTarget, valid: () => boolean) {
		this.restore();
		if (!this.ready) {
			this.pending = { target, valid };
			return;
		}
		this.deliver({ target: valid() ? target : null, queued: false });
	}
	setReady(ready: boolean) {
		this.ready = ready;
		if (!ready || !this.pending) return;
		const pending = this.pending;
		this.pending = undefined;
		this.deliver({ target: pending.valid() ? pending.target : null, queued: true });
	}
	clear() {
		this.pending = undefined;
		this.ready = false;
	}
}

export const taskNotificationNavigation = new TaskNotificationNavigation(
	() => {
		const window = getWindow();
		if (!window) return;
		if (window.isMinimized()) window.restore();
		// 关窗到托盘时窗口是隐藏态：show() 才把它带回来
		window.show();
		window.focus();
	},
	(click) => getWindow()?.webContents.send(IpcChannels.TaskNotificationClick, click),
);

export const taskNotificationObserver = new TaskNotificationObserver({
	enabled: () => nativeNotifications.enabled,
	background: () => {
		const window = getWindow();
		return window !== undefined && (!window.isFocused() || !window.isVisible() || window.isMinimized());
	},
	ready: () => nativeNotifications.ready,
	send: (kind, target, valid) =>
		nativeNotifications.send(kind, () =>
			taskNotificationNavigation.click(target, () => valid() && sessionFileExists(target)),
		),
});

/** 会话文件不在（被删/搬走）时不跳转，交给渲染端提示不可用 */
function sessionFileExists(target: TaskNotificationTarget): boolean {
	return !target.sessionFile || existsSync(target.sessionFile);
}

/** 通知逻辑出问题也不能打断 SDK 事件投递，更不能把跑成功的任务变成报错 */
export function observeTaskNotification(
	payload: SessionEventEnvelope,
	getMeta: () => SessionMeta | undefined,
) {
	try {
		taskNotificationObserver.observe(payload, getMeta);
	} catch {
		log.warn("Task notification observation unavailable");
	}
}

export function setTaskNotificationNavigationReady(
	{ ready }: { ready: boolean },
	event?: IpcMainInvokeEvent,
) {
	const window = getWindow();
	if (
		!window ||
		!event ||
		event.sender !== window.webContents ||
		event.senderFrame !== event.sender.mainFrame ||
		typeof ready !== "boolean"
	)
		throw new Error("Invalid notification navigation source");
	taskNotificationNavigation.setReady(ready);
}

export function initializeTaskNotifications() {
	// 用 quit 而不是 before-quit：后者可能被未发送消息确认拦下，拦下后通知还得能点
	app.once("quit", () => {
		taskNotificationObserver.stop();
		taskNotificationNavigation.clear();
	});
}
