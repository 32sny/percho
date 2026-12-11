import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { trayCopyFor, trayIconPath } from "./tray-resources";

describe("trayCopyFor", () => {
	it("中文系统取中文文案，其余取英文", () => {
		expect(trayCopyFor("zh-CN").show).toBe("显示主窗口");
		expect(trayCopyFor("zh-TW").quit).toBe("退出");
		expect(trayCopyFor("en-US").show).toBe("Show main window");
		expect(trayCopyFor("de-DE").quit).toBe("Quit");
	});

	it("空/异常 locale 回落英文，不抛错", () => {
		expect(trayCopyFor("").show).toBe("Show main window");
	});
});

describe("trayIconPath", () => {
	it("打包后走 resources/desktop-icons/icon.png", () => {
		// 用 join 构造期望值：Windows 反斜杠与 POSIX 斜杠都按平台走，不写死分隔符
		expect(trayIconPath({ packaged: true, resourcesPath: "/res", appPath: "/app" })).toBe(
			join("/res", "desktop-icons", "icon.png"),
		);
	});

	it("开发态走仓库里的 build/icon.png", () => {
		expect(trayIconPath({ packaged: false, resourcesPath: "/res", appPath: "/app" })).toBe(
			join("/app", "build", "icon.png"),
		);
	});
});
