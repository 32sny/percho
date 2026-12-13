// @vitest-environment happy-dom
import type { TurnFileChange } from "@percho/shared";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../i18n", () => ({ useT: () => (key: string) => key }));

import { DiffFileCard, type WorktreeFilePatch } from "./DiffFileCard";

function patch(value: string): string {
	return `--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-old\n+${value}\n`;
}

const file: TurnFileChange = {
	path: "x.ts",
	added: 1,
	removed: 1,
	sections: [{ toolCallKey: "wt:x.ts", kind: "edit" }],
};

let host: HTMLDivElement;
let root: Root;

function render(loadPatch: () => Promise<WorktreeFilePatch>, loadToken: number) {
	act(() => {
		root.render(
			<DiffFileCard
				file={file}
				defaultOpen={false}
				cwd={"C:/fixture"}
				worktree={{ loadPatch, version: loadToken, statsKnown: true }}
			/>,
		);
	});
}

function expand() {
	const details = host.querySelector("details");
	if (!details) throw new Error("details missing");
	act(() => {
		details.open = true;
		details.dispatchEvent(new Event("toggle"));
	});
}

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

describe("DiffFileCard 工作区按需加载", () => {
	it("收起时不拉 patch（打开面板不为每个文件起 git 进程）", () => {
		const loadPatch = vi.fn(async () => ({ patch: patch("one"), added: 1, removed: 1 }));
		render(loadPatch, 0);
		expect(loadPatch).not.toHaveBeenCalled();
	});

	it("展开才拉一次并渲染内容；重渲染不重复拉取", async () => {
		const loadPatch = vi.fn(async () => ({ patch: patch("one"), added: 1, removed: 1 }));
		render(loadPatch, 0);
		expand();
		await act(async () => {});
		expect(loadPatch).toHaveBeenCalledTimes(1);
		expect(host.textContent).toContain("one");
		// 内联闭包每渲染换引用，但同一代次不得重复取
		render(loadPatch, 0);
		await act(async () => {});
		expect(loadPatch).toHaveBeenCalledTimes(1);
	});

	it("刷新代次变化时已展开的卡重取（不显示上一版差异）", async () => {
		const first = vi.fn(async () => ({ patch: patch("one"), added: 1, removed: 1 }));
		render(first, 0);
		expand();
		await act(async () => {});
		expect(host.textContent).toContain("one");

		const second = vi.fn(async () => ({ patch: patch("two"), added: 1, removed: 1 }));
		render(second, 1);
		await act(async () => {});
		expect(second).toHaveBeenCalledTimes(1);
		expect(host.textContent).toContain("two");
		expect(host.textContent).not.toContain("one");
	});

	it("加载失败只在本卡提示，不自动重试", async () => {
		const loadPatch = vi.fn(async () => {
			throw new Error("git failed");
		});
		render(loadPatch, 0);
		expand();
		await act(async () => {});
		expect(loadPatch).toHaveBeenCalledTimes(1);
		expect(host.textContent).toContain("diff.loadFailed");
	});

	it("后端截断的 patch 有显式提示，不当成文件内容渲染", async () => {
		const loadPatch = vi.fn(async () => ({
			patch: "@@ -1 +1 @@\n-old\n+new\n… [truncated 12034 characters]",
			added: 1,
			removed: 1,
		}));
		render(loadPatch, 0);
		expand();
		await act(async () => {});
		expect(host.textContent).toContain("diff.patchTruncated");
		expect(host.querySelector(".diff-truncated")).not.toBeNull();
	});
});
