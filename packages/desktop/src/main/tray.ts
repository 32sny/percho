import { app, Menu, nativeImage, Tray } from "electron";
import { trayCopyFor, trayIconPath } from "./tray-resources";

/**
 * 系统托盘：关窗只收起到托盘，应用继续跑（`window.ts` 的 close 拦截配合 `setCloseToTray`）。
 *
 * 纯函数部分在 `tray-resources.ts`（不碰 electron，可单测）；这里只做 electron 侧。
 */

export interface AppTrayHandles {
	/** 点图标 / 菜单「显示主窗口」 */
	onShow: () => void;
	/** 菜单「退出」：必须走既有的退出确认流程，不能直接 app.quit() */
	onQuit: () => void;
}

/**
 * 创建托盘。返回 null 表示创建失败（图标缺失等）——此时不启用「关窗到托盘」，
 * 保持原有「关窗即退」语义，不把用户困在没有托盘的隐藏窗口里。
 */
export function createAppTray(handles: AppTrayHandles): Tray | null {
	const copy = trayCopyFor(app.getLocale());
	let tray: Tray | null = null;
	try {
		const icon = nativeImage.createFromPath(
			trayIconPath({
				packaged: app.isPackaged,
				resourcesPath: process.resourcesPath,
				appPath: app.getAppPath(),
			}),
		);
		if (icon.isEmpty()) throw new Error("tray icon is empty");
		tray = new Tray(icon);
		tray.setToolTip(app.getName());
		tray.setContextMenu(
			Menu.buildFromTemplate([
				{ label: copy.show, click: () => handles.onShow() },
				{ type: "separator" },
				{ label: copy.quit, click: () => handles.onQuit() },
			]),
		);
		tray.on("click", () => handles.onShow());
		return tray;
	} catch (error) {
		console.error("创建系统托盘失败，保持关窗即退行为", error);
		tray?.destroy();
		return null;
	}
}
