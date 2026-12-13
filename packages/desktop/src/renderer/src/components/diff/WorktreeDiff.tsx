import type { TurnFileChange } from "@percho/shared";
import { getPi } from "../../api";
import { useT } from "../../i18n";
import { DiffFileCard, type WorktreeFilePatch } from "./DiffFileCard";
import type { WorktreeGroup, WorktreeRow } from "./worktree-rows";

/** 单文件 patch：未跟踪文件由后端用空设备生成「新文件」伪 patch，这里不区分 */
async function loadFilePatch(cwd: string | null, path: string): Promise<WorktreeFilePatch> {
	if (!cwd) return { patch: null, added: null, removed: null };
	const result = await getPi().gitDiff({ cwd, path, patch: true, stat: true });
	const file = result.files[0];
	return {
		patch: result.patch,
		added: file?.additions ?? null,
		removed: file?.deletions ?? null,
		binary: file?.binary === true,
	};
}

/** 分组渲染顺序（行本身已由 buildWorktreeRows 按同序去重） */
const GROUP_ORDER: WorktreeGroup[] = ["conflict", "unstaged", "staged", "untracked"];

/**
 * 工作区变更视图（默认视图）：git 工作区对 HEAD 的真实改动。
 * 与「按轮」的分工——这里回答「磁盘上现在到底改了什么」（含 bash 改动、手改、子代理改动），
 * 单文件 patch 在展开时才拉，避免打开面板就为每个文件起一个 git 进程。
 */
export function WorktreeDiff({
	cwd,
	rows,
	loading,
	notGitRepo,
	error,
	version,
}: {
	cwd: string | null;
	rows: readonly WorktreeRow[];
	loading: boolean;
	notGitRepo: boolean;
	error: string | null;
	/** 刷新代次（透传给卡片，展开中的卡跟着重取） */
	version: number;
}) {
	const t = useT();

	if (notGitRepo) return <div className="diff-side-empty">{t("diff.notGitRepo")}</div>;
	if (error) {
		return (
			<div className="diff-side-empty" title={error}>
				{t("diff.loadFailed")}
			</div>
		);
	}
	if (rows.length === 0) {
		return <div className="diff-side-empty">{loading ? t("diff.loading") : t("diff.empty")}</div>;
	}

	const groups = GROUP_ORDER.map((group) => ({
		group,
		label:
			group === "conflict"
				? t("diff.groupConflict")
				: group === "unstaged"
					? t("diff.groupUnstaged")
					: group === "staged"
						? t("diff.groupStaged")
						: t("diff.groupUntracked"),
		items: rows.filter((row) => row.group === group),
	})).filter((g) => g.items.length > 0);

	return (
		<>
			{groups.map(({ group, label, items }, groupIndex) => (
				<div className="diff-turn-group" key={group}>
					<div className="diff-tg-head">
						<span className="diff-tg-title">{label}</span>
						<span className="diff-tg-sum">{items.length}</span>
					</div>
					{items.map((row, index) => {
						const file: TurnFileChange = {
							path: row.path,
							added: row.added ?? 0,
							removed: row.removed ?? 0,
							sections: [{ toolCallKey: `wt:${row.path}`, kind: "edit" }],
						};
						return (
							<DiffFileCard
								key={row.path}
								file={file}
								cwd={cwd}
								/* 默认只展开全列表的第一张卡，其余收起 */
								defaultOpen={groupIndex === 0 && index === 0}
								worktree={{
									loadPatch: () => loadFilePatch(cwd, row.path),
									version,
									statsKnown: row.added !== null,
								}}
							/>
						);
					})}
				</div>
			))}
		</>
	);
}
