import { defineConfig } from "vitest/config";

/**
 * 仅为「在仓库根目录临时跑一次全量」准备。
 *
 * 正式测试入口是 `npm test`（走 workspaces，各自用包内 vitest.config.ts）。
 * 根目录直接跑时若不指定 projects，vitest 会用默认 include 扫遍整个仓库，
 * 把 `.local/tmp/` 下的临时工作副本当成第二份测试收集进来（gitignore 里的本地目录），
 * 于是同一份用例报两遍、且缺少包内 jsx/deps 设置而整片失败。
 */
export default defineConfig({
	test: {
		projects: ["packages/*"],
	},
});
