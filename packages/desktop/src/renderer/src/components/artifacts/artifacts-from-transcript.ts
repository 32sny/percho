export interface ArtifactItem {
	id: string;
	toolKey: string;
	path: string;
	fileName: string;
	content: string;
	diff?: string;
	fileType: "html" | "svg" | "javascript" | "typescript" | "css" | "json" | "markdown" | "other";
	previewable: boolean;
	sourceTool: "write" | "edit" | "read";
	stat?: { added: number; removed: number };
	timestamp: number;
}

/** transcript 里工具调用的最小形状（历史消息与流式工具共用，仅本模块内部使用） */
interface TranscriptToolLike {
	name?: unknown;
	args?: unknown;
	key?: unknown;
	diff?: unknown;
}

export interface TranscriptMessageLike {
	tools?: unknown;
	timestamp?: unknown;
}

function inferFileType(path: string): {
	type: ArtifactItem["fileType"];
	previewable: boolean;
} {
	const lower = path.toLowerCase();
	if (lower.endsWith(".html") || lower.endsWith(".htm")) return { type: "html", previewable: true };
	if (lower.endsWith(".svg")) return { type: "svg", previewable: true };
	if (lower.endsWith(".md")) return { type: "markdown", previewable: true };
	if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return { type: "typescript", previewable: false };
	if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs")) {
		return { type: "javascript", previewable: false };
	}
	if (lower.endsWith(".css")) return { type: "css", previewable: false };
	if (lower.endsWith(".json")) return { type: "json", previewable: false };
	return { type: "other", previewable: false };
}

function parseArgsSafe(argsStr: unknown): Record<string, unknown> | null {
	if (!argsStr) return null;
	if (typeof argsStr === "object") return argsStr as Record<string, unknown>;
	if (typeof argsStr !== "string") return null;
	try {
		const parsed: unknown = JSON.parse(argsStr);
		return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

/** 稳健的应用局部编辑补丁；基线为空时原样返回（窗口外的文件重建不出内容，由磁盘口径兜底） */
function applyEditsSafe(baseText: string, edits: unknown): string {
	if (!baseText || !Array.isArray(edits)) return baseText;
	let current = baseText;
	for (const item of edits) {
		if (item && typeof item === "object") {
			const oldText = (item as { oldText?: unknown }).oldText;
			const newText = (item as { newText?: unknown }).newText;
			if (typeof oldText === "string" && typeof newText === "string" && oldText) {
				current = current.replace(oldText, newText);
			}
		}
	}
	return current;
}

/** 裸 SVG 包一层 HTML，否则 iframe 里没法居中显示 */
function wrapSvgIfBare(content: string): string {
	if (content.includes("<!DOCTYPE html>") || content.includes("<html")) return content;
	return `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>body{margin:0;display:flex;align-items:center;justify-content:center;height:100vh;background:#0d1117;color:#e6edf3;}svg{max-width:90vw;max-height:90vh;}</style></head><body>${content}</body></html>`;
}

/** 一次工具调用能确定的公共字段（write / edit 两分支共用，避免赋值逻辑写两遍） */
interface ToolArtifactBase {
	path: string;
	toolKey: string;
	fileName: string;
	diff?: string;
	fileType: ArtifactItem["fileType"];
	previewable: boolean;
	timestamp: number;
}

function toArtifact(base: ToolArtifactBase, content: string, sourceTool: "write" | "edit"): ArtifactItem {
	return {
		id: base.path,
		toolKey: base.toolKey,
		path: base.path,
		fileName: base.fileName,
		content,
		diff: base.diff,
		fileType: base.fileType,
		previewable: base.previewable,
		sourceTool,
		timestamp: base.timestamp,
	};
}

/** 从一次工具调用抽出公共字段；没有可用 path 时返回 null（该工具直接忽略） */
function readToolBase(
	rawTool: unknown,
	msgTimestamp: number | undefined,
	now: number,
): ToolArtifactBase | null {
	if (!rawTool || typeof rawTool !== "object") return null;
	const tool = rawTool as TranscriptToolLike;
	const parsedArgs = parseArgsSafe(tool.args);
	const rawPath = typeof parsedArgs?.path === "string" ? parsedArgs.path.trim() : null;
	if (!rawPath) return null;
	const { type, previewable } = inferFileType(rawPath);
	return {
		path: rawPath,
		toolKey: typeof tool.key === "string" && tool.key ? tool.key : rawPath,
		fileName: rawPath.split(/[/\\]/).pop() || rawPath,
		diff: typeof tool.diff === "string" ? tool.diff : undefined,
		fileType: type,
		previewable,
		timestamp: typeof msgTimestamp === "number" && msgTimestamp > 0 ? msgTimestamp : now,
	};
}

/**
 * 从会话消息重放出「产物清单」（纯函数，无内部状态，便于单测）。
 *
 * 口径边界（重要）：这里只做 transcript 重建——它依赖被重放的工具调用是否还在已加载的历史窗口里。
 * 创建文件的 `write` 若已滚出窗口，产物内容会是空串。真实内容以磁盘为准（`useWorkspaceFileContent`），
 * 所以本函数只负责「有哪些文件、类型、时间、diff」这些元信息，以及作为磁盘读取失败时的最后回落。
 *
 * @param now 时间戳兜底（工具调用没带时间时用），注入以保持可测
 */
/** 把一次工具调用写入产物表：write 覆盖、edit 叠加，其它工具忽略 */
function applyTool(
	map: Map<string, ArtifactItem>,
	rawTool: unknown,
	msgTimestamp: number | undefined,
	now: number,
): void {
	const base = readToolBase(rawTool, msgTimestamp, now);
	if (!base) return;
	const toolName = String((rawTool as TranscriptToolLike).name || "").toLowerCase();
	const parsedArgs = parseArgsSafe((rawTool as TranscriptToolLike).args);
	const existing = map.get(base.path);

	if (toolName === "write") {
		const content = typeof parsedArgs?.content === "string" ? parsedArgs.content : "";
		map.set(base.path, toArtifact(base, base.fileType === "svg" ? wrapSvgIfBare(content) : content, "write"));
		return;
	}

	if (toolName === "edit") {
		const updated = applyEditsSafe(existing ? existing.content : "", parsedArgs?.edits);
		// edit 没带 diff 时沿用 write 的，保证卡片仍能看到补丁
		map.set(base.path, toArtifact({ ...base, diff: base.diff || existing?.diff }, updated, "edit"));
	}
}

export function artifactsFromTranscript(
	messages: readonly TranscriptMessageLike[] | null | undefined,
	streamingTools?: readonly unknown[] | null,
	now: number = Date.now(),
): ArtifactItem[] {
	const map = new Map<string, ArtifactItem>();

	for (const msg of messages ?? []) {
		if (!Array.isArray(msg?.tools)) continue;
		const timestamp = typeof msg.timestamp === "number" ? msg.timestamp : undefined;
		for (const tool of msg.tools) applyTool(map, tool, timestamp, now);
	}

	// 正在流式的实时工具：还没进历史消息，但用户已经想看见
	if (Array.isArray(streamingTools)) {
		for (const tool of streamingTools) applyTool(map, tool, undefined, now);
	}

	return Array.from(map.values()).sort((a, b) => b.timestamp - a.timestamp);
}
