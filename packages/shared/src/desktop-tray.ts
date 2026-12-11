/**
 * 系统托盘的文案（main 进程没有 renderer 的 i18n，所以放在 shared 里按语言取）。
 *
 * 语义：关闭主窗口只是收起到托盘，应用继续跑；真正退出走托盘菜单或 ⌘Q，
 * 且必须经过「有未发送消息时确认」的既有流程，不能被托盘绕过。
 */
export interface DesktopTrayCopy {
	readonly show: string;
	readonly quit: string;
}

export const DESKTOP_TRAY_COPY: Record<"zh" | "en", DesktopTrayCopy> = {
	zh: { show: "显示主窗口", quit: "退出" },
	en: { show: "Show main window", quit: "Quit" },
};
