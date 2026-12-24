import { existsSync } from "node:fs";
import { validateMcpServerConfig } from "@earendil-works/pi-coding-agent";
import { isMcpServerOverride, mcpNamespace } from "@earendil-works/pi-mcp";

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * SDK 1.8.0 起 stdio 的 `command` 不再自动拆分内嵌参数：整串会被当作可执行文件名。
 * 引号包裹的完整路径与确实存在的带空格路径放行，其余带空白的命令视为内嵌参数。
 */
function looksLikeEmbeddedCommandArgs(command: string): boolean {
	const trimmed = command.trim();
	if (!/\s/.test(trimmed)) return false;
	if (/^(["'])[^"']*\1$/.test(trimmed)) return false;
	return !existsSync(trimmed);
}

/**
 * Validate candidate objects before writing. The SDK file loader only accepts paths, so this adapter
 * keeps its merge order without staging candidate files; upgrade tests compare it with the real loader.
 */
export function inspectMcpConfigs(
	global: unknown,
	project?: unknown,
): {
	errors: string[];
	validGlobalNames: Set<string>;
	overriddenGlobalNames: Set<string>;
} {
	const errors: string[] = [];
	const validGlobalNames = new Set<string>();
	const overriddenGlobalNames = new Set<string>();
	const effective = new Map<string, object>();
	for (const [scope, file] of [
		["global", global],
		["project", project],
	] as const) {
		if (file === undefined) continue;
		if (!record(file) || (file.mcpServers !== undefined && !record(file.mcpServers))) {
			errors.push(`${scope}: expected an object with an "mcpServers" object`);
			continue;
		}
		if (file.autoEnableCodemode !== undefined && typeof file.autoEnableCodemode !== "boolean") {
			errors.push(`${scope}: autoEnableCodemode must be a boolean`);
		}
		for (const [name, raw] of Object.entries((file.mcpServers ?? {}) as Record<string, unknown>)) {
			let value = raw;
			if (scope === "project" && record(raw) && isMcpServerOverride(raw)) {
				const base = effective.get(name);
				if (!base) {
					errors.push(`${scope}: server "${name}" needs "command" or "url", or a global server to override`);
					continue;
				}
				if (Object.keys(raw).some((key) => !["enabled", "exposure", "toolExposure"].includes(key))) {
					errors.push(`${scope}: server "${name}": an override can only set enabled, exposure, toolExposure`);
					continue;
				}
				value = { ...base, ...raw };
			}
			const result = validateMcpServerConfig(name, value);
			if (typeof result === "string") {
				errors.push(`${scope}: ${result}`);
				continue;
			}
			if ("command" in result && looksLikeEmbeddedCommandArgs(result.command)) {
				errors.push(
					`${scope}: server "${name}": "command" 不再自动拆分内嵌参数，请把可执行文件写在 "command"，其余参数拆到 "args"（Windows 上 npx/pnpm 等可用 "cmd" + ["/c", ...]）`,
				);
				continue;
			}
			const clash = [...effective.keys()].find(
				(other) => other !== name && mcpNamespace(other) === mcpNamespace(name),
			);
			if (clash) {
				errors.push(`${scope}: server "${name}" conflicts with "${clash}"`);
				continue;
			}
			if (
				scope === "project" &&
				"url" in result &&
				result.auth &&
				!(record(raw) && isMcpServerOverride(raw))
			) {
				errors.push(`${scope}: server "${name}": auth is only allowed in the global mcp.json`);
				continue;
			}
			effective.set(name, result);
			if (scope === "global") validGlobalNames.add(name);
			else if (validGlobalNames.has(name)) overriddenGlobalNames.add(name);
		}
	}
	return { errors, validGlobalNames, overriddenGlobalNames };
}

export function validateMcpConfigs(global: unknown, project?: unknown): string[] {
	return inspectMcpConfigs(global, project).errors;
}
