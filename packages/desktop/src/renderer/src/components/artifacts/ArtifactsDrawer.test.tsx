// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pi = vi.hoisted(() => ({ readWorkspaceFile: vi.fn() }));

vi.mock("../../api", () => ({ getPi: () => pi }));
vi.mock("../../i18n", () => ({ useT: () => (key: string) => key }));
// 会话里只有一次 edit、没有 write：transcript 重建出来必然是空内容（历史窗口外的真实情形）
vi.mock("../../stores/transcript", () => ({
	useTranscriptStore: (selector: (state: unknown) => unknown) =>
		selector({
			bySession: {
				s1: { messages: [{ tools: [{ name: "edit", args: { path: "docs/a.md", edits: [] } }] }] },
			},
		}),
}));
vi.mock("../../stores/sessions", () => ({
	useSessionsStore: (selector: (state: unknown) => unknown) =>
		selector({ activeSessionId: "s1", sessions: [{ sessionId: "s1", cwd: "C:/repo" }], cwd: "C:/repo" }),
}));

import { ArtifactsDrawer } from "./ArtifactsDrawer";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});
afterEach(async () => {
	await act(() => root.unmount());
	host.remove();
});

describe("产物预览：磁盘内容到位后必须刷新", () => {
	it("transcript 重建为空时，磁盘内容到达后 srcDoc 变成真实内容", async () => {
		pi.readWorkspaceFile.mockResolvedValue({
			ok: true,
			content: "# 你好\n正文",
			bytes: 12,
			truncated: false,
			binary: false,
		});
		act(() => {
			root.render(<ArtifactsDrawer />);
		});
		await act(async () => {});

		const iframe = host.querySelector("iframe");
		expect(iframe).not.toBeNull();
		expect(iframe?.getAttribute("srcdoc") ?? "").toContain("你好");
	});

	it("磁盘读取失败时回落 transcript（不编内容、也不永久空白）", async () => {
		pi.readWorkspaceFile.mockResolvedValue({ ok: false, error: "file not found" });
		act(() => {
			root.render(<ArtifactsDrawer />);
		});
		await act(async () => {});
		expect(pi.readWorkspaceFile).toHaveBeenCalledWith({ cwd: "C:/repo", path: "docs/a.md" });
	});

	it("内容未到位时不挂空 iframe，到位后再创建并带内容", async () => {
		let resolveRead: (value: unknown) => void = () => {};
		pi.readWorkspaceFile.mockReturnValue(
			new Promise((resolve) => {
				resolveRead = resolve;
			}),
		);
		act(() => {
			root.render(<ArtifactsDrawer />);
		});

		// 载入中：没有 iframe（空 srcdoc 的 iframe 在 Electron 里会“看起来一直白”），但有占位说明
		expect(host.querySelector("iframe")).toBeNull();
		expect(host.querySelector(".art-preview-placeholder")?.textContent).toContain("载入中");

		await act(async () => {
			resolveRead({ ok: true, content: "# 到位了", bytes: 11, truncated: false, binary: false });
		});

		const iframe = host.querySelector("iframe");
		expect(iframe).not.toBeNull();
		expect(iframe?.getAttribute("srcdoc") ?? "").toContain("到位了");
		expect(host.querySelector(".art-preview-placeholder")).toBeNull();
	});
});
