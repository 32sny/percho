// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("../diff/DiffSidebar", () => ({ DiffSidebar: () => <div data-panel="changes" /> }));
vi.mock("../git-lens/GitLens", () => ({ GitLens: () => <div data-panel="git" /> }));
vi.mock("../artifacts/ArtifactsDrawer", () => ({ ArtifactsDrawer: () => <div data-panel="artifacts" /> }));

import { useUiStore } from "../../stores/ui";
import { PanelShell } from "./PanelShell";
import { RightPanel } from "./RightPanel";

let host: HTMLDivElement;
let root: Root;

const initialState = useUiStore.getState();

function render(node: React.ReactElement) {
	act(() => {
		root.render(node);
	});
}

beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	useUiStore.setState(initialState, true);
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});
afterEach(async () => {
	await act(() => root.unmount());
	host.remove();
	vi.useRealTimers();
});

describe("PanelShell", () => {
	it("三个 tab 常驻，选中态跟 activeTab 走", () => {
		render(
			<PanelShell open activeTab="git" onTabChange={() => {}} onClose={() => {}}>
				<div />
			</PanelShell>,
		);
		const tabs = Array.from(host.querySelectorAll('[role="tab"]'));
		expect(tabs.map((t) => t.textContent)).toEqual(["diff.title", "panel.git", "panel.artifacts"]);
		expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
		expect(tabs[0]?.getAttribute("aria-selected")).toBe("false");
	});

	it("点 tab 只上报目标，不自己改选中态", () => {
		const onTabChange = vi.fn();
		render(
			<PanelShell open activeTab="changes" onTabChange={onTabChange} onClose={() => {}}>
				<div />
			</PanelShell>,
		);
		act(() => {
			host.querySelectorAll('[role="tab"]')[2]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});
		expect(onTabChange).toHaveBeenCalledWith("artifacts");
	});

	it("Esc 只在打开时关闭", () => {
		const onClose = vi.fn();
		render(
			<PanelShell open={false} activeTab="changes" onTabChange={() => {}} onClose={onClose}>
				<div />
			</PanelShell>,
		);
		act(() => {
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		});
		expect(onClose).not.toHaveBeenCalled();

		render(
			<PanelShell open activeTab="changes" onTabChange={() => {}} onClose={onClose}>
				<div />
			</PanelShell>,
		);
		act(() => {
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		});
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("收起态整块 inert，避免焦点落到屏幕外的 tab 上", () => {
		render(
			<PanelShell open={false} activeTab="changes" onTabChange={() => {}} onClose={() => {}}>
				<div />
			</PanelShell>,
		);
		const aside = host.querySelector("aside");
		expect(aside?.hasAttribute("inert")).toBe(true);
		expect(aside?.classList.contains("rp-open")).toBe(false);
	});
});

describe("RightPanel", () => {
	it("只挂当前 tab 的面板（互斥渲染）", () => {
		useUiStore.setState({ rightPanelOpen: true, rightPanelTab: "git" });
		render(<RightPanel />);
		expect(host.querySelectorAll("[data-panel]")).toHaveLength(1);
		expect(host.querySelector("[data-panel]")?.getAttribute("data-panel")).toBe("git");
	});

	it("切 tab 换面板；关闭即刻卸载（并列布局宽度瞬变，没有退场动画要等）", async () => {
		useUiStore.setState({ rightPanelOpen: true, rightPanelTab: "changes" });
		render(<RightPanel />);
		expect(host.querySelector("[data-panel]")?.getAttribute("data-panel")).toBe("changes");

		act(() => {
			useUiStore.getState().setRightPanelTab("artifacts");
		});
		expect(host.querySelector("[data-panel]")?.getAttribute("data-panel")).toBe("artifacts");

		act(() => {
			useUiStore.getState().closeRightPanel();
		});
		// 并列布局下宽度瞬变为 0，内容同步卸载（不残留后台数据拉取）
		expect(host.querySelector("[data-panel]")).toBeNull();
		expect(host.querySelector("aside")?.classList.contains("rp-open")).toBe(false);
	});

	it("再打开时内容重新挂载（收起态不保留后台数据拉取）", async () => {
		vi.useFakeTimers();
		useUiStore.setState({ rightPanelOpen: false });
		render(<RightPanel />);
		expect(host.querySelector("[data-panel]")).toBeNull();
		act(() => {
			useUiStore.getState().openRightPanel("changes");
		});
		expect(host.querySelector("[data-panel]")?.getAttribute("data-panel")).toBe("changes");
	});

	it("产物展开态透传成外壳宽度态（按钮改了 store，外壳必须跟着变）", () => {
		useUiStore.setState({ rightPanelOpen: true, rightPanelTab: "artifacts", artifactsExpanded: true });
		render(<RightPanel />);
		const aside = host.querySelector("aside");
		expect(aside?.classList.contains("is-expanded")).toBe(true);
		// 展开态禁用拖拽：把手不渲染（比断言内联宽度更稳，happy-dom 对 min() 宽度支持不一致）
		expect(host.querySelector(".rp-resize-handle")).toBeNull();
	});

	it("展开态只对产物 tab 生效，切到别的 tab 回落成普通宽度", () => {
		useUiStore.setState({ rightPanelOpen: true, rightPanelTab: "artifacts", artifactsExpanded: true });
		render(<RightPanel />);
		act(() => {
			useUiStore.getState().setRightPanelTab("changes");
		});
		const aside = host.querySelector("aside");
		expect(aside?.classList.contains("is-expanded")).toBe(false);
		expect(host.querySelector(".rp-resize-handle")).not.toBeNull();
	});
});
