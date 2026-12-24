// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({
	mounts: 0,
	lastProps: null as Record<string, unknown> | null,
}));

vi.mock("markstream-react", () => ({
	MermaidBlockNode: (props: Record<string, unknown>) => {
		stub.lastProps = props;
		// 用 React 的 key 重挂载语义验证：每次渲染都算一次挂载
		stub.mounts += 1;
		return null;
	},
	setCustomComponents: () => {},
	setDefaultI18nMap: () => {},
}));
vi.mock("mermaid", () => ({ default: { parse: async () => true } }));
vi.mock("../../i18n", () => ({
	useT: () => (key: string) => key,
	translate: (_language: string, key: string) => key,
	useI18nStore: {
		getState: () => ({ language: "zh" }),
		subscribe: () => () => {},
	},
}));

import { MermaidBlock } from "./MermaidBlock";

let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;

beforeEach(() => {
	stub.mounts = 0;
	stub.lastProps = null;
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	vi.unstubAllGlobals();
});

function node(code: string) {
	return { code, loading: false } as never;
}

describe("MermaidBlock 主题与放大属性透传", () => {
	it("切换明暗主题时重挂载图表节点，让 SVG 重新按新主题绘制", async () => {
		await act(async () => {
			root.render(<MermaidBlock isDark={false} node={node("flowchart TD\nA-->B")} />);
		});
		const darkMount = stub.mounts;
		await act(async () => {
			root.render(<MermaidBlock isDark={true} node={node("flowchart TD\nA-->B")} />);
		});
		expect(stub.mounts).toBeGreaterThan(darkMount);
		expect(stub.lastProps?.isDark).toBe(true);
	});

	it("带前置配置的图在放大弹窗里保留 data-mermaid-authored-config 标记", async () => {
		const code = "---\ntitle: 有配置\n---\nflowchart TD\nA-->B";
		await act(async () => {
			root.render(<MermaidBlock isDark={false} node={node(code)} />);
		});
		expect(container.querySelector(".md-mermaid")?.getAttribute("data-mermaid-authored-config")).toBe(
			"true",
		);
		const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		const onOpenModal = stub.lastProps?.onOpenModal as (e: { svgElement: SVGElement }) => void;
		onOpenModal({ svgElement: svg });
		expect(svg.hasAttribute("data-mermaid-authored-config")).toBe(true);
	});

	it("无前置配置的图在放大弹窗里不写标记，也不在卡片上写标记", async () => {
		const code = "flowchart TD\nA-->B";
		await act(async () => {
			root.render(<MermaidBlock isDark={false} node={node(code)} />);
		});
		expect(container.querySelector(".md-mermaid")?.getAttribute("data-mermaid-authored-config")).toBeNull();
		const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		svg.setAttribute("data-mermaid-authored-config", "");
		const onOpenModal = stub.lastProps?.onOpenModal as (e: { svgElement: SVGElement }) => void;
		onOpenModal({ svgElement: svg });
		expect(svg.hasAttribute("data-mermaid-authored-config")).toBe(false);
	});
});
