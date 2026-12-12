import type { GitFileChange, GitStatusEntry, GitStatusResult } from "@percho/shared";

/** 工作区视图的分组：冲突最紧急，其次未暂存、已暂存、未跟踪 */
export type WorktreeGroup = "conflict" | "unstaged" | "staged" | "untracked";

export interface WorktreeRow {
	path: string;
	group: WorktreeGroup;
	/** 已跟踪文件来自聚合 numstat；未跟踪文件为 null（展开时才取，避免开局为每个文件起 git 进程） */
	added: number | null;
	removed: number | null;
	binary: boolean;
}

export interface WorktreeSummary {
	files: number;
	added: number;
	removed: number;
	untracked: number;
	truncated: boolean;
}

/**
 * 状态表 + 聚合 diff 统计 → 渲染行（纯函数）。
 * 归属按「冲突 → 未暂存 → 已暂存 → 未跟踪」首次命中，同路径只出现一次：
 * 部分暂存的文件同时出现在 staged 与 unstaged，而单文件 diff 口径是 HEAD 对工作区，
 * 分两组渲染只会展示同一份 patch 两遍。
 */
export function buildWorktreeRows(status: GitStatusResult, files: readonly GitFileChange[]): WorktreeRow[] {
	const counts = new Map(files.map((file) => [file.path, file]));
	const buckets: Array<[WorktreeGroup, GitStatusEntry[]]> = [
		["conflict", status.conflicts],
		["unstaged", status.unstaged],
		["staged", status.staged],
		["untracked", status.untracked],
	];
	const seen = new Set<string>();
	const rows: WorktreeRow[] = [];
	for (const [group, entries] of buckets) {
		for (const entry of entries) {
			if (!entry.path || seen.has(entry.path)) continue;
			seen.add(entry.path);
			const file = counts.get(entry.path);
			rows.push({
				path: entry.path,
				group,
				added: file?.additions ?? null,
				removed: file?.deletions ?? null,
				binary: file?.binary === true,
			});
		}
	}
	return rows;
}

export function summarizeWorktree(status: GitStatusResult, rows: readonly WorktreeRow[]): WorktreeSummary {
	let added = 0;
	let removed = 0;
	let untracked = 0;
	for (const row of rows) {
		added += row.added ?? 0;
		removed += row.removed ?? 0;
		if (row.group === "untracked") untracked++;
	}
	return { files: rows.length, added, removed, untracked, truncated: status.truncated };
}
