// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useI18nStore } from "../../i18n";
import { classifyBashActivity } from "./bash-activity";
import { PreviewTicker } from "./PreviewTicker";

const args = (command: string) => JSON.stringify({ command });

it("Bash 命令分类：常见命令映射到细分动作，无法归类或带 --help 时返回 null", () => {
	expect(classifyBashActivity(args("rg -n foo src"))).toBe("searchCode");
	expect(classifyBashActivity(args("cd /p && git diff --stat"))).toBe("changes");
	expect(classifyBashActivity(args("git show HEAD:README.md"))).toBe("readFile");
	expect(classifyBashActivity(args("npx vitest run test/a.test.ts"))).toBe("test");
	expect(classifyBashActivity(args("npm run build"))).toBe("build");
	expect(classifyBashActivity(args("sed -n '10,20p' file.ts"))).toBe("readFile");
	expect(classifyBashActivity(args("find . -name '*.ts' -delete"))).toBeNull();
	expect(classifyBashActivity(args("git push --dry-run"))).toBeNull();
	expect(classifyBashActivity(args("ls --help"))).toBeNull();
	expect(classifyBashActivity("")).toBeNull();
	expect(classifyBashActivity('{"command":"rg foo')).toBeNull();
});

let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;

beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	useI18nStore.getState().setLanguage("zh");
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	vi.unstubAllGlobals();
});

it("PreviewTicker 的 Bash 工具行显示细分动作文案，并跟随中英文切换", async () => {
	const items = [{ kind: "tool" as const, id: "t1", name: "bash", text: args("rg -n foo src") }];
	await act(async () => {
		root.render(<PreviewTicker items={items} />);
	});
	expect(container.textContent).toContain("正在搜索代码");
	expect(container.textContent).not.toContain("执行命令");
	await act(async () => {
		useI18nStore.getState().setLanguage("en");
	});
	expect(container.textContent).toContain("Searching code");
});

it("无法归类的 Bash 命令与非 Bash 工具保持通用工具名", async () => {
	await act(async () => {
		root.render(
			<PreviewTicker items={[{ kind: "tool", id: "t2", name: "bash", text: args("ls --help") }]} />,
		);
	});
	expect(container.textContent).toContain("执行命令");
});
