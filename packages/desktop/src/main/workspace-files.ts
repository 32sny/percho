import { open, stat } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";
import type { ReadWorkspaceFileOptions, ReadWorkspaceFileResult } from "@percho/shared";

/** 单个文件读取上限：再大就是日志/构建产物，预览没有意义 */
const MAX_BYTES = 2 * 1024 * 1024;
/** 二进制判定只看开头：真实文本文件不会在前 8KB 出现 NUL */
const BINARY_SNIFF_BYTES = 8_000;

function isBinarySample(buffer: Buffer): boolean {
	const limit = Math.min(buffer.length, BINARY_SNIFF_BYTES);
	for (let i = 0; i < limit; i++) {
		if (buffer[i] === 0) return true;
	}
	return false;
}

/** 路径必须落在 cwd 内：产物路径来自会话记录，不能当成可信输入 */
function isInsideRoot(root: string, target: string): boolean {
	return target === root || target.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

/**
 * 读工作区文件（只读）：
 * - 越界路径拒绝（防 `../` 穿越读取工作区外的文件）；
 * - 超过上限按上限读并置 `truncated`，绝不静默截断成「完整内容」；
 * - 二进制返回空内容 + `binary: true`，由界面明说，而不是显示空白。
 */
export async function readWorkspaceFile(options: ReadWorkspaceFileOptions): Promise<ReadWorkspaceFileResult> {
	if (!options?.cwd || !options?.path) return { ok: false, error: "cwd and path are required" };
	const root = resolve(options.cwd);
	const target = isAbsolute(options.path) ? resolve(options.path) : resolve(root, options.path);
	if (!isInsideRoot(root, target)) return { ok: false, error: "path is outside the workspace" };

	let stats: Awaited<ReturnType<typeof stat>>;
	try {
		stats = await stat(target);
	} catch {
		return { ok: false, error: "file not found" };
	}
	if (!stats.isFile()) return { ok: false, error: "not a regular file" };

	const length = Math.min(stats.size, MAX_BYTES);
	const handle = await open(target, "r");
	try {
		const buffer = Buffer.alloc(length);
		const { bytesRead } = await handle.read(buffer, 0, length, 0);
		const sample = buffer.subarray(0, bytesRead);
		if (isBinarySample(sample)) {
			return { ok: true, content: "", bytes: stats.size, truncated: stats.size > MAX_BYTES, binary: true };
		}
		return {
			ok: true,
			content: sample.toString("utf8"),
			bytes: stats.size,
			truncated: stats.size > MAX_BYTES,
			binary: false,
		};
	} finally {
		await handle.close();
	}
}
