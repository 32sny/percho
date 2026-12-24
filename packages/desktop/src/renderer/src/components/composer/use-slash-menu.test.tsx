// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useSlashMenu } from "./use-slash-menu";

const pi = vi.hoisted(() => ({
	listSlashCommands: vi.fn(async () => [
		{ name: "name", description: "name", source: "builtin", supported: true },
		{ name: "model", description: "model", source: "builtin", supported: true },
	]),
}));
vi.mock("../../api", () => ({ getPi: () => pi }));
vi.mock("../../i18n", () => ({ useT: () => (key: string) => key }));

function key(name: string) {
	return {
		key: name,
		shiftKey: false,
		nativeEvent: { isComposing: false },
		preventDefault: () => {},
	} as unknown as React.KeyboardEvent<HTMLDivElement>;
}

it("/ 菜单方向键在首尾环绕而不是越界停留在列表外", async () => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	const setSlashCommand = vi.fn();
	const handleSend = vi.fn(async () => {});
	let actions!: ReturnType<typeof useSlashMenu>;
	function Probe() {
		actions = useSlashMenu({
			activeSessionId: "session",
			cwd: "/project",
			trustVersion: 0,
			text: "/",
			slashCommand: null,
			setSlashCommand,
			editorRef: { current: null },
			ensureSession: vi.fn(async () => "session"),
			runSlashCommand: vi.fn(async () => true),
			handleSend,
			showFeedback: vi.fn(),
			setError: vi.fn(),
		});
		return null;
	}
	const host = document.createElement("div");
	const root = createRoot(host);
	try {
		await act(async () => root.render(<Probe />));
		await act(async () => actions.updateToken("/", 1));
		expect(actions.slashOpen).toBe(true);
		await act(async () => actions.handleKeyDown(key("ArrowUp")));
		expect(actions.slashSelected).toBe(1);
		await act(async () => actions.handleKeyDown(key("ArrowDown")));
		expect(actions.slashSelected).toBe(0);
		await act(async () => actions.handleKeyDown(key("ArrowUp")));
		await act(async () => actions.handleKeyDown(key("Enter")));
		expect(handleSend).not.toHaveBeenCalled();
		expect(setSlashCommand).toHaveBeenCalledWith("model");
	} finally {
		await act(async () => root.unmount());
		vi.unstubAllGlobals();
	}
});
