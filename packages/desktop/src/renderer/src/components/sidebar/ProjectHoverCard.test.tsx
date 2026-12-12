import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

type HoverEntry = { pendingPermissions: unknown[]; pendingDialogs: unknown[]; agentActive: boolean };

const harness = vi.hoisted(() => ({
	language: "zh",
	entries: {} as Record<string, HoverEntry>,
}));

vi.mock("../../i18n", async () => {
	const { zh } = await import("../../i18n/zh");
	const { en } = await import("../../i18n/en");
	return {
		useT: () => (key: string, params?: Record<string, string | number>) => {
			const node = key
				.split(".")
				.reduce<unknown>(
					(value, part) => (value as Record<string, unknown>)[part],
					harness.language === "zh" ? zh : en,
				);
			const template = typeof node === "string" ? node : key;
			return params
				? template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? `{${name}}`))
				: template;
		},
	};
});
vi.mock("../../stores/transcript", () => ({
	useTranscriptStore: (select: (state: { bySession: Record<string, HoverEntry> }) => unknown) =>
		select({ bySession: harness.entries }),
}));
// SSR 只检查文本与语义结构：Portal 展平仅用于序列化，不声称覆盖真实定位与事件传播。
// 环境是 node（无 document）：给 `createPortal(children, document.body)` 的第二个实参一个空占位即可。
vi.stubGlobal("document", { body: {} });
vi.mock("react-dom", async (original) => ({
	...(await original<typeof import("react-dom")>()),
	createPortal: (children: React.ReactNode) => children,
}));

import { countProjectSessions, ProjectHoverCard } from "./ProjectHoverCard";

const entry = (patch: Partial<HoverEntry> = {}): HoverEntry => ({
	pendingPermissions: [],
	pendingDialogs: [],
	agentActive: false,
	...patch,
});

function render(
	patch: { sessionIds?: string[]; cwd?: string; pinned?: boolean; totalSessions?: number } = {},
) {
	return renderToStaticMarkup(
		React.createElement(ProjectHoverCard, {
			cwd: patch.cwd ?? "C:\\Users\\Administrator\\Desktop\\Percho",
			label: "我的工程",
			pinned: patch.pinned ?? false,
			totalSessions: patch.totalSessions ?? 10,
			sessionIds: patch.sessionIds ?? [],
			anchor: {} as HTMLButtonElement,
			cardRef: { current: null },
			onEdit: vi.fn(),
			onTogglePin: vi.fn(),
			onClose: vi.fn(),
			onKeepOpen: vi.fn(),
			onRelease: vi.fn(),
			onFocus: vi.fn(),
			onBlur: vi.fn(),
		}),
	);
}

describe("ProjectHoverCard（SSR，非视觉验收）", () => {
	it("显示项目名、完整窗口路径与统计行图标", () => {
		const html = render();
		expect(html).toContain("我的工程");
		expect(html).toContain("10 次聊天");
		// 项目卡是唯一展示目录的地方：按 Codex 给完整路径，不折叠成 ~
		expect(html).toContain("C:\\Users\\Administrator\\Desktop\\Percho");
		expect(html).not.toContain("~/Desktop/Percho");
		// 统计行保留前置 glyph（对话气泡，对齐 Codex），不靠纯文字识别
		expect(html).toContain("M21 15a2 2 0 0 1-2 2H7l-4 4V5");
		expect(html).toContain("编辑项目");
		expect(html).not.toContain('role="alert"');
	});

	it("右上角常显置顶按钮，状态随 pinned 切换文案", () => {
		expect(render({ pinned: false })).toContain('aria-label="置顶"');
		const pinned = render({ pinned: true });
		expect(pinned).toContain('aria-label="取消置顶"');
		expect(pinned).toContain('aria-pressed="true"');
	});

	it("只有真实运行态才补「等待中 / 活跃」，未加载会话只进总数", () => {
		harness.entries = { A: entry({ agentActive: true }), B: entry({ pendingDialogs: [{}] }) };
		const html = render({ sessionIds: ["A", "B", "C"] });
		expect(html).toContain("1 个等待中");
		expect(html).toContain("1 个活跃聊天");

		harness.entries = {};
		const quiet = render({ sessionIds: ["A", "B"] });
		expect(quiet).not.toContain("等待中");
		expect(quiet).not.toContain("活跃");
	});

	it("置顶项目在卡头带图钉 glyph", () => {
		expect(render({ pinned: true })).toContain("<svg");
		expect(render({ pinned: false })).not.toContain("pin");
	});
});

describe("countProjectSessions", () => {
	it("审批/对话等待优先，同一会话不重复算作活跃", () => {
		expect(
			countProjectSessions(
				{
					A: entry({ agentActive: true, pendingPermissions: [{}] }),
					B: entry({ agentActive: true }),
					C: entry(),
				},
				["A", "B", "C", "missing"],
			),
		).toEqual({ attention: 1, working: 1 });
	});
});
