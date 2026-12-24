import "./pi-package-dir";
import "./dev-agent-dir";
import "./fix-path";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createLogger, initLogging, PiBackend } from "@percho/backend";
import { app, BrowserWindow, dialog, Menu, nativeTheme, net, protocol, screen, shell } from "electron";
import { backgroundsDir } from "./background";
import { registerIpc } from "./ipc";
import { initLanObserver, type LanObserverHandle } from "./lan";
import { createQuitConfirmationRequest, pendingMessageCount } from "./message-control-exit";
import { attachRendererWatchdog } from "./renderer-watchdog";
import { createAppTray } from "./tray";
import { UiPluginManager, uiPluginsResourcesDir } from "./ui-plugins/manager";
import { loadUiState } from "./ui-state";
import { initUpdater, scheduleAutoUpdateCheck } from "./updater";
import { applyChromeTheme, createWindow, markQuitting, resolveTheme, setCloseToTray } from "./window";
import { sanitizeWindowBounds } from "./window-bounds";

const log = createLogger("main");

/**
 * 正常取消（AbortController.abort）会抛 AbortError，不该弹 Electron 的未捕获异常对话框。
 * 只过滤这一种；其余照常记日志并交给 Electron 默认处理（不要自己吞掉真实崩溃）。
 */
function isAbortError(value: unknown): boolean {
	return (
		value instanceof Error &&
		(value.name === "AbortError" ||
			value.message.includes("aborted") ||
			value.message.includes("Operation aborted"))
	);
}

process.on("uncaughtException", (error) => {
	if (isAbortError(error)) {
		log.debug("忽略取消操作产生的 AbortError", { message: (error as Error).message });
		return;
	}
	log.error("未捕获异常", error);
});

process.on("unhandledRejection", (reason) => {
	if (isAbortError(reason)) {
		log.debug("忽略取消操作产生的 AbortError", { message: (reason as Error).message });
		return;
	}
	log.error("未处理的 Promise 拒绝", reason);
});
let backend: PiBackend;
let uiPluginsManager: UiPluginManager;
let lanObserver: LanObserverHandle | undefined;
let quitConfirmed = false;
let quitRequest: (() => Promise<void>) | undefined;
let appTray: ReturnType<typeof createAppTray> = null;

function requestQuit(): Promise<void> {
	quitRequest ??= createQuitConfirmationRequest({
		getSnapshots: () => (backend ? backend.getMessageControlSnapshots() : []),
		confirm: async (count) => {
			const { response } = await dialog.showMessageBox({
				type: "warning",
				title: "退出 Percho",
				message: `仍有 ${count} 条消息尚未发送。退出后这些消息不会出现在对话历史中。`,
				buttons: ["继续退出", "取消"],
				defaultId: 1,
				cancelId: 1,
			});
			return response === 0;
		},
		quit: async () => {
			quitConfirmed = true;
			// 正常退出等待主进程已接收的插件状态写入落盘（强制退出不保证）
			await uiPluginsManager?.pluginState.shutdown().catch((error) => {
				log.warn("quit cleanup failed", error);
			});
			app.quit();
		},
	});
	return quitRequest();
}

/** 把主窗口带回前台（托盘点击 / 菜单「显示主窗口」） */
function showMainWindow(): void {
	const [win] = BrowserWindow.getAllWindows();
	if (!win) return;
	if (win.isMinimized()) win.restore();
	win.show();
	win.focus();
}

export function confirmQuitWithPendingMessages(confirmed: boolean): void {
	if (confirmed) void requestQuit();
	else quitConfirmed = false;
}

/**
 * 追加进每次会话系统提示词的桌面端段落（每次调用都付费，保持精简）。
 * 让 agent 知道自己跑在 Percho 桌面端、界面可被 UI 插件定制、以及定制流程与信任门。
 */
const UI_PLUGIN_PROMPT: string[] = [
	"你运行在 Percho 桌面端（Electron 图形界面），用户通过图形聊天界面与你交互，不是 CLI 终端。",
	"Percho 的界面可以用 UI 插件定制：当前可替换「工具调用卡 / 子代理卡 / 任务列表面板」三处组件。",
	"用户想改界面、或问「界面能改什么」时：读 ~/.percho/ui-plugins/SPEC.md（示例在 _examples/ 目录），按规范写一个插件，保存即自动热重载。",
	"写完引导用户去「设置 → UI 插件」打开总开关并启用（信任门：agent 不能代劳）。",
];

/** renderer 加载自定义背景图的协议（pi-bg://background/<文件名>，只读 userData/backgrounds/） */
const BG_PROTOCOL = "pi-bg";

protocol.registerSchemesAsPrivileged([
	{ scheme: BG_PROTOCOL, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// Windows/Linux 不显示默认应用菜单（File/Edit/...）；macOS 菜单在系统菜单栏且承担复制粘贴等快捷键，保留
if (process.platform !== "darwin") Menu.setApplicationMenu(null);
// 系统深浅色变化（或用户切换主题导致 themeSource 变更）→ 同步窗口底色与 Windows 窗口按钮覆盖层
nativeTheme.on("updated", () => applyChromeTheme(nativeTheme.themeSource));
// Windows 桌面通知（Toast）必须带 AppUserModelID 才落得到通知中心；与 electron-builder 的 appId 一致
if (process.platform === "win32") app.setAppUserModelId("io.github.jaxton07.percho");

app.whenReady().then(async () => {
	initLogging(join(app.getPath("userData"), "logs"));
	log.info("app ready", { version: app.getVersion(), userData: app.getPath("userData") });

	// 自定义背景图协议：pi-bg://background/<文件名> → userData/backgrounds/<文件名>（文件名白名单防路径穿越）
	protocol.handle(BG_PROTOCOL, (request) => {
		const name = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, "");
		if (!/^[\w.-]+$/.test(name)) return new Response("invalid background name", { status: 400 });
		return net.fetch(pathToFileURL(join(backgroundsDir(), name)).toString());
	});

	backend = new PiBackend({
		// Windows 默认启用 PowerShell（SDK 默认只有 bash，Windows 上大概率没装）；其余平台沿用 SDK 默认。
		// 必须用 `+name` 修饰符：纯名字数组会被 pi 当成白名单，把扩展工具（channel_*/web_search/codemode/MCP…）全过滤掉
		tools: process.platform === "win32" ? ["+bash", "+powershell"] : undefined,
		// 桌面端集成：UI 插件技能目录 + 内置协作 skill 目录（均随包分发）+ 系统提示词段落
		// MCP OAuth 授权页交给系统浏览器（官方内置 mcp 扩展用；缺省则扩展自行回落到平台默认浏览器）
		openExternal: (url) => shell.openExternal(url),
		desktopIntegration: {
			appendSystemPrompt: UI_PLUGIN_PROMPT,
			additionalSkillPaths: [
				join(uiPluginsResourcesDir(), "skills"),
				// 内置协作 skill（channel-pickup/design-handoff）：语义上与 UI 插件无关，独立目录分发
				app.isPackaged ? join(process.resourcesPath, "skills") : join(__dirname, "../../resources/skills"),
			],
		},
	});
	await backend.init();
	attachRendererWatchdog(backend);

	lanObserver = await initLanObserver(
		backend,
		join(app.getPath("userData"), "lan-observer.json"),
		join(app.getPath("userData"), "lan-audit.jsonl"),
	);
	uiPluginsManager = new UiPluginManager();
	await uiPluginsManager.init();
	registerIpc(backend, uiPluginsManager, lanObserver);
	await initUpdater();
	scheduleAutoUpdateCheck();
	const uiState = await loadUiState();
	// main 进程原生主题与 app 设置对齐（Windows 窗口按钮覆盖层/后续主题切换的 system 解析依赖它）
	nativeTheme.themeSource = uiState?.theme ?? "system";
	// 窗口位置/尺寸记忆：写盘时只保证尺寸合法，「这块屏还在不在」在这里校验（进程就绪后才能取 screen）——
	// 拔屏/换屏后的旧 bounds 会被判空或夹回可见区，不会把窗口开到看不见的地方
	const initialBounds = sanitizeWindowBounds(
		uiState?.windowBounds ?? null,
		screen.getAllDisplays().map((display) => display.workArea),
	);
	createWindow(resolveTheme(uiState?.theme), initialBounds, () => {
		void requestQuit();
	});

	// 托盘：建成功才启用「关窗到托盘」；建失败保持原「关窗即退」，不把用户困在隐藏窗口
	appTray = createAppTray({
		onShow: () => showMainWindow(),
		// 走既有退出确认流程（有未发送消息时会拦一次），不直接 app.quit()
		onQuit: () => void requestQuit(),
	});
	setCloseToTray(appTray !== null);

	app.on("activate", () => {
		const [win] = BrowserWindow.getAllWindows();
		// macOS 关窗只是隐藏窗口：点 Dock 图标要把原窗口（含会话与草稿）原样带回来
		if (win) {
			if (win.isMinimized()) win.restore();
			win.show();
			win.focus();
			return;
		}
		createWindow(resolveTheme(uiState?.theme), initialBounds, () => {
			void requestQuit();
		});
	});
});

app.on("window-all-closed", () => {
	if (process.platform !== "darwin") void requestQuit();
});

app.on("before-quit", (event) => {
	const pendingCount = backend ? pendingMessageCount(backend.getMessageControlSnapshots()) : 0;
	if (pendingCount > 0 && !quitConfirmed) {
		event.preventDefault();
		void requestQuit();
		return;
	}
	// 先放行 close 拦截：否则 macOS 下 ⌘Q 会被当成「关窗 → 隐藏」而退不掉
	markQuitting();
	appTray?.destroy();
	appTray = null;
	void lanObserver?.stop();
	backend?.dispose();
	uiPluginsManager?.disposeWatcher();
});
