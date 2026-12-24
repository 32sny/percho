// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useAtCompletion } from "./use-at-completion";

const pi = vi.hoisted(() => ({
	listProjectFiles: vi.fn(async () => ["README.md", "package.json"]),
}));
vi.mock("../../api", () => ({ getPi: () => pi }));

function key(name: string) {
	return {
		key: name,
		shiftKey: false,
		nativeEvent: { isComposing: false },
		preventDefault: () => {},
	} as unknown as React.KeyboardEvent<HTMLDivElement>;
}

it("@ 菜单方向键在首尾环绕，回车选中真实文件", async () => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	const replaceRangeWithReference = vi.fn();
	let actions!: ReturnType<typeof useAtCompletion>;
	function Probe() {
		actions = useAtCompletion({
			cwd: "/project",
			draftKey: "session",
			text: "@",
			attachments: [],
			slashOpen: false,
			setAttachments: vi.fn(),
			editorRef: {
				current: {
					replaceRangeWithReference,
					replaceRange: vi.fn(),
					focus: vi.fn(),
					setSelectionRange: vi.fn(),
				} as unknown as NonNullable<Parameters<typeof useAtCompletion>[0]["editorRef"]["current"]>,
			},
		});
		return null;
	}
	const host = document.createElement("div");
	const root = createRoot(host);
	try {
		await act(async () => root.render(<Probe />));
		await act(async () => {
			actions.updateToken("@", 1);
		});
		await act(async () => {
			await Promise.resolve();
		});
		expect(actions.atOpen).toBe(true);
		expect(actions.atFiltered).toEqual(["README.md", "package.json"]);
		await act(async () => actions.handleKeyDown(key("ArrowUp")));
		expect(actions.atSelected).toBe(1);
		await act(async () => actions.handleKeyDown(key("ArrowDown")));
		expect(actions.atSelected).toBe(0);
		await act(async () => actions.handleKeyDown(key("ArrowUp")));
		await act(async () => actions.handleKeyDown(key("Enter")));
		expect(replaceRangeWithReference).toHaveBeenCalledWith(0, 1, {
			type: "file",
			path: "/project/package.json",
			label: "package.json",
		});
	} finally {
		await act(async () => root.unmount());
		vi.unstubAllGlobals();
	}
});
