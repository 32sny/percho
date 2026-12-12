import {
	type NotificationLanguage,
	type NotificationSendResult,
	TASK_NOTIFICATION_COPY,
} from "@percho/shared";
import { app, Notification } from "electron";

/** 系统通知里显示的应用名：app.getName() 在开发态是包名，直接写产品名 */
const NOTIFICATION_TITLE = "Percho";

interface NativeNotice {
	once(event: "show" | "failed" | "close" | "click", listener: () => void): void;
	show(): void;
	close(): void;
}

/**
 * 系统通知适配层：`show` 只说明系统接下了请求，不是「用户看到了」——
 * 勿扰模式下可能什么回调都不来，所以超时也按已提交结算。
 */
export class NativeNotifications {
	language: NotificationLanguage = "en";
	enabled = true;
	private notices = new Set<NativeNotice>();
	/** 关掉开关后旧通知的点击不再跳转（generation 递增即作废旧闭包） */
	private generation = 0;
	private preferenceRevision = 0;
	/** 启动时读取偏好还没回来，先别弹通知 */
	ready: Promise<void> = Promise.resolve();
	constructor(
		private readonly supported: () => boolean,
		private readonly create: (body: string) => NativeNotice,
	) {}
	setLanguage(language: unknown) {
		if (language !== "zh" && language !== "en") throw new Error("Unsupported notification language");
		this.language = language;
	}
	setEnabled(enabled: boolean) {
		this.preferenceRevision += 1;
		this.enabled = enabled;
		if (!enabled) {
			this.generation += 1;
			this.close();
		}
	}
	/** 启动恢复偏好：读取期间用户手动改过（revision 变了）就不覆盖他的选择 */
	restoreEnabled(load: () => Promise<boolean>) {
		const revision = this.preferenceRevision;
		this.ready = load()
			.then((enabled) => {
				if (revision === this.preferenceRevision) this.setEnabled(enabled);
			})
			.catch(() => {});
	}
	send(kind: "completed" | "failed" | "test", onClick?: () => void): Promise<NotificationSendResult> {
		if (!this.supported()) return Promise.resolve("unsupported");
		return new Promise((resolve) => {
			const generation = this.generation;
			let notice: NativeNotice | undefined;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const finish = (result: NotificationSendResult) => {
				clearTimeout(timer);
				resolve(result);
			};
			try {
				notice = this.create(TASK_NOTIFICATION_COPY[this.language][kind]);
				const owned = notice;
				this.notices.add(owned);
				notice.once("show", () => finish("submitted"));
				notice.once("failed", () => {
					this.notices.delete(owned);
					finish("failed");
				});
				notice.once("close", () => this.notices.delete(owned));
				notice.once("click", () => {
					this.notices.delete(owned);
					if (generation === this.generation && (kind === "test" || this.enabled)) onClick?.();
				});
				// 勿扰等场景系统不会回调任何事件：超时按已提交结算，避免测试按钮一直转圈
				timer = setTimeout(() => finish("submitted"), 1500);
				notice.show();
			} catch {
				if (notice) this.notices.delete(notice);
				finish("failed");
			}
		});
	}
	close() {
		for (const notice of this.notices) notice.close();
		this.notices.clear();
	}
}

export const nativeNotifications = new NativeNotifications(
	() => Notification.isSupported(),
	(body) => new Notification({ title: NOTIFICATION_TITLE, body }),
);

export function initializeNativeNotifications() {
	// 用 quit（已是确定退出，不能再被取消）：before-quit 可能因未发送消息被拦下，那时关掉存量通知是错的
	app.once("quit", () => nativeNotifications.close());
	// 通知文案跟随应用界面语言；中文系统默认中文，其余英文
	nativeNotifications.language = app.getLocale().startsWith("zh") ? "zh" : "en";
}
