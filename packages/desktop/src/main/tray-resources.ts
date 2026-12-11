import { join } from "node:path";
import { DESKTOP_TRAY_COPY, type DesktopTrayCopy } from "@percho/shared";

/**
 * 托盘相关的纯逻辑（不碰 electron，便于在 node 环境单测）。
 */

/** 按系统语言取托盘文案（只支持中/英，其他按英文） */
export function trayCopyFor(locale: string): DesktopTrayCopy {
	return locale.toLowerCase().startsWith("zh") ? DESKTOP_TRAY_COPY.zh : DESKTOP_TRAY_COPY.en;
}

/**
 * 托盘图标路径。
 * - 打包后：`electron-builder.yml` 的 extraResources 把 `build/icon.png` 放到 `resources/desktop-icons/icon.png`
 * - 开发态：直接用仓库里的 `packages/desktop/build/icon.png`
 */
export function trayIconPath(opts: { packaged: boolean; resourcesPath: string; appPath: string }): string {
	return opts.packaged
		? join(opts.resourcesPath, "desktop-icons", "icon.png")
		: join(opts.appPath, "build", "icon.png");
}
