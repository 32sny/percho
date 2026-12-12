// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { revealCopy } from "../ui/FilePathMenu";
import { projectMenuItems } from "./ProjectMenu";

const t = (key: string) => key;

describe("projectMenuItems", () => {
	it("基础只有置顶；给了 onRemove 才出移除（危险项 + 分隔线）", () => {
		const base = projectMenuItems(t, { pinned: false, onTogglePin: vi.fn() });
		expect(base.map((i) => i.key)).toEqual(["pin"]);

		const withRemove = projectMenuItems(t, { pinned: false, onTogglePin: vi.fn(), onRemove: vi.fn() });
		expect(withRemove.map((i) => i.key)).toEqual(["pin", "remove"]);
		expect(withRemove.find((i) => i.key === "remove")).toMatchObject({ danger: true, separatorBefore: true });
	});

	it("给了 onEdit 才出「编辑项目」，位置在置顶之后、不复危险项", () => {
		const ops = { pinned: false, onTogglePin: vi.fn(), onEdit: vi.fn(), onRemove: vi.fn() };
		const items = projectMenuItems(t, ops);
		expect(items.map((i) => i.key)).toEqual(["pin", "edit", "remove"]);
		expect(items.find((i) => i.key === "edit")?.icon).toBeTruthy();
		items.find((i) => i.key === "edit")?.onSelect?.();
		expect(ops.onEdit).toHaveBeenCalledTimes(1);
		expect(ops.onRemove).not.toHaveBeenCalled();
	});

	it("给了 onReveal + 标签才出「在文件管理器打开」，且每项都带图标", () => {
		const reveal = revealCopy("win32");
		const items = projectMenuItems(t, {
			pinned: false,
			onTogglePin: vi.fn(),
			onReveal: vi.fn(),
			revealLabel: reveal.label,
			onRemove: vi.fn(),
		});
		expect(items.map((i) => i.key)).toEqual(["pin", "reveal", "remove"]);
		for (const item of items) expect(item.icon, `${item.key} 缺少图标`).toBeTruthy();
	});

	it("只有回调没有标签时不渲染该项（避免出现空文案菜单项）", () => {
		const items = projectMenuItems(t, { pinned: false, onTogglePin: vi.fn(), onReveal: vi.fn() });
		expect(items.map((i) => i.key)).toEqual(["pin"]);
	});

	it("点击「在文件管理器打开」只触发 reveal，不误触移除", () => {
		const ops = { onTogglePin: vi.fn(), onReveal: vi.fn(), onRemove: vi.fn() };
		const items = projectMenuItems(t, { pinned: false, revealLabel: "pathMenu.reveal", ...ops });
		items.find((i) => i.key === "reveal")?.onSelect?.();
		expect(ops.onReveal).toHaveBeenCalledTimes(1);
		expect(ops.onRemove).not.toHaveBeenCalled();
	});
});

describe("revealCopy", () => {
	it("按平台取词：访达 / 资源管理器 / 通用文件夹", () => {
		expect(revealCopy("darwin").label).toContain("reveal");
		expect(revealCopy("win32").label).toContain("Explorer");
		expect(revealCopy("linux").label).toContain("Folder");
	});
});
