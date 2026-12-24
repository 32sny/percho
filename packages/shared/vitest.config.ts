import { defineConfig } from "vitest/config";

/**
 * 包内配置，用于在 `packages/shared` 目录执行 `npx vitest run`。
 *
 * vitest 在包目录启动时会向上查找配置；仓库根有一份带 `projects: ["packages/*"]` 的配置，
 * 包内没有自己的配置文件时会被根配置接管并启动失败。这里保持默认测试选项不变。
 */
export default defineConfig({});
