import { defineConfig } from "vitest/config";

// Renderer production builds use the automatic React JSX runtime.
export default defineConfig({
	esbuild: { jsx: "automatic" },
	test: {
		setupFiles: ["./vitest.setup.ts"],
		// 客户端回归测试需拦截 markstream 动态加载的浏览器编辑器。
		server: { deps: { inline: [/markstream-react/] } },
	},
});
