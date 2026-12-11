import type { SessionMeta } from "@percho/shared";
import { describe, expect, it } from "vitest";
import { setDailyDirForTest } from "../../lib/daily";
import { sessionAvatarTone, sessionLetter, sessionProjectDir, sessionTitle } from "./session-status";

function meta(overrides: Partial<SessionMeta>): SessionMeta {
	return { sessionId: "s1", cwd: "/proj/demo", active: true, messageCount: 0, createdAt: 1, ...overrides };
}

it.each(["C:\\Users\\test\\percho", "D:\\代码\\percho\\", "C:/Users/test/percho/"])(
	"Windows 路径的默认标题、项目名和头像均取目录末级：%s",
	(cwd) => {
		const session = meta({ cwd });
		expect(sessionTitle(session, "Untitled")).toBe("percho");
		expect(sessionProjectDir(session)).toBe("percho");
		expect(sessionLetter(session)).toBe("p");
	},
);

describe("sessionTitle", () => {
	it("优先用户/自动命名", () => {
		expect(sessionTitle(meta({ name: "重构权限模块" }), "未命名会话")).toBe("重构权限模块");
	});

	it("无标题回落项目目录末级", () => {
		expect(sessionTitle(meta({ cwd: "/work/code/ai/percho" }), "未命名会话")).toBe("percho");
	});

	it("无目录时回落未命名占位", () => {
		expect(sessionTitle(meta({ cwd: "/" }), "Untitled")).toBe("Untitled");
	});
});

describe("sessionProjectDir", () => {
	it("取 cwd 末级", () => {
		expect(sessionProjectDir(meta({ cwd: "/a/b/c" }))).toBe("c");
		expect(sessionProjectDir(meta({ cwd: "/" }))).toBe("");
	});
});

describe("sessionLetter", () => {
	it("项目名首字母，无则 P", () => {
		expect(sessionLetter(meta({ cwd: "/work/ai-ops" }))).toBe("a");
		expect(sessionLetter(meta({ cwd: "/" }))).toBe("P");
	});
});

// 顶栏胶囊 / 左侧轨道 / 悬浮列表三处共用这一份色板：优先级写错就是三处视觉不一致
describe("sessionAvatarTone", () => {
	const project = meta({ cwd: "/proj/demo" });

	it("审批优先，其次只读子代理（fork 特有：上游已去掉 readOnly 分支）", () => {
		expect(sessionAvatarTone(meta({ readOnly: true }), "attention", true)).toBe("text-amber-500");
		expect(sessionAvatarTone(meta({ readOnly: true }), "idle", true)).toBe("text-accent");
	});

	it("当前会话与日常空间都是墨色，其余浅灰", () => {
		expect(sessionAvatarTone(project, "idle", true)).toBe("text-ink");
		expect(sessionAvatarTone(project, "idle", false)).toBe("text-ink-faint");

		// 日常空间：需要注入 dailyDir 才判得出来
		setDailyDirForTest("/daily");
		expect(sessionAvatarTone(meta({ cwd: "/daily" }), "idle", false)).toBe("text-ink");
		setDailyDirForTest(null);
	});

	it("工作中不再由色调表达（粒子替代），色调函数只管非工作中态", () => {
		// 工作中走 ThinkingOrb；此处只锁定它不会因 working 而把颜色说成琥珀之类
		expect(sessionAvatarTone(project, "working", true)).toBe("text-ink");
	});
});
