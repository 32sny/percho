import type { GitFileChange, GitStatusResult } from "@percho/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getPi } from "../../api";
import { useTranscriptStore } from "../../stores/transcript";
import {
	buildWorktreeRows,
	summarizeWorktree,
	type WorktreeRow,
	type WorktreeSummary,
} from "./worktree-rows";

interface WorktreeState {
	status: GitStatusResult | null;
	files: GitFileChange[];
	loading: boolean;
	/** 每次成功重拉的代次：已展开的卡片据此丢掉旧 patch，避免刷新后还显示上一版差异 */
	version: number;
	/** 「Not a git repository」是正常回落（按轮视图仍可用），与真正的读取失败分开 */
	notGitRepo: boolean;
	error: string | null;
}

const EMPTY_STATE: WorktreeState = {
	status: null,
	files: [],
	loading: false,
	version: 0,
	notGitRepo: false,
	error: null,
};

const EMPTY_ROWS: WorktreeRow[] = [];
const EMPTY_SUMMARY: WorktreeSummary = { files: 0, added: 0, removed: 0, untracked: 0, truncated: false };

function isNotGitRepo(error: unknown): boolean {
	return /not a git repository/i.test(String(error));
}

/**
 * 工作区变更数据源（git 状态 + 聚合增删统计）：
 * 面板打开 / 一轮跑完 / 窗口回到前台 / 手动刷新时重拉，不做文件系统监听（见 docs/PLAN-right-panel.md §五）。
 * 单文件 patch 不在这里取——展开某张卡时才拉，避免打开面板就为每个文件起一个 git 进程。
 */
export function useWorktreeChanges({
	cwd,
	sessionId,
	enabled,
}: {
	cwd: string | null;
	sessionId: string | null;
	enabled: boolean;
}): {
	rows: WorktreeRow[];
	summary: WorktreeSummary;
	loading: boolean;
	/** 刷新代次：已展开的卡片据此重取 patch */
	version: number;
	notGitRepo: boolean;
	error: string | null;
	reload: () => void;
} {
	const [state, setState] = useState<WorktreeState>(EMPTY_STATE);
	const requestSeq = useRef(0);

	const load = useCallback(async () => {
		if (!cwd) {
			setState(EMPTY_STATE);
			return;
		}
		const seq = ++requestSeq.current;
		setState((prev) => ({ ...prev, loading: true }));
		try {
			const [status, diff] = await Promise.all([
				getPi().gitStatus({ cwd }),
				getPi().gitDiff({ cwd, patch: false, stat: true }),
			]);
			if (requestSeq.current !== seq) return;
			setState((prev) => ({
				status,
				files: diff.files,
				loading: false,
				version: prev.version + 1,
				notGitRepo: false,
				error: null,
			}));
		} catch (error) {
			if (requestSeq.current !== seq) return;
			const notGitRepo = isNotGitRepo(error);
			setState((prev) => ({
				status: null,
				files: [],
				loading: false,
				version: prev.version,
				notGitRepo,
				error: notGitRepo ? null : String(error),
			}));
		}
	}, [cwd]);

	useEffect(() => {
		if (!enabled) return;
		void load();
	}, [enabled, load]);

	// 一轮跑完（agentActive true → false）即重拉；纯布尔选择器，不订阅 transcript 对象
	const agentActive = useTranscriptStore((s) =>
		sessionId ? s.bySession[sessionId]?.agentActive === true : false,
	);
	const previousActive = useRef(agentActive);
	useEffect(() => {
		const wasActive = previousActive.current;
		previousActive.current = agentActive;
		if (enabled && wasActive && !agentActive) void load();
	}, [agentActive, enabled, load]);

	// 去外部编辑器改完回来：focus 即重拉（成本只有两条 git 命令）
	useEffect(() => {
		if (!enabled) return;
		const onFocus = () => void load();
		window.addEventListener("focus", onFocus);
		return () => window.removeEventListener("focus", onFocus);
	}, [enabled, load]);

	const rows = useMemo(
		() => (state.status ? buildWorktreeRows(state.status, state.files) : EMPTY_ROWS),
		[state.status, state.files],
	);
	const summary = useMemo(
		() => (state.status ? summarizeWorktree(state.status, rows) : EMPTY_SUMMARY),
		[state.status, rows],
	);

	return {
		rows,
		summary,
		loading: state.loading,
		version: state.version,
		notGitRepo: state.notGitRepo,
		error: state.error,
		reload: () => void load(),
	};
}
