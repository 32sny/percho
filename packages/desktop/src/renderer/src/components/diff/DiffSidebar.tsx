import { deriveTurnChanges, type TurnChanges } from "@percho/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { getPi } from "../../api";
import type { Translate } from "../../i18n";
import { useT } from "../../i18n";
import { selectActiveCwd } from "../../lib/active-cwd";
import { useSessionsStore } from "../../stores/sessions";
import { useTranscriptStore } from "../../stores/transcript";
import { useUiStore } from "../../stores/ui";
import { RefreshIcon } from "../icons";
import { DiffFileCard } from "./DiffFileCard";
import { useWorktreeChanges } from "./use-worktree-changes";
import { WorktreeDiff } from "./WorktreeDiff";
import type { WorktreeSummary } from "./worktree-rows";

/** 空 turn 列表稳定引用（selector/useMemo 缺省，禁内联新数组） */
const EMPTY_TURNS: TurnChanges[] = [];

/** 工作区视图头部的补充说明（截断 / 未跟踪文件不计行数），两者都没有时返回空串不渲染 */
function worktreeNotes(summary: WorktreeSummary, t: Translate): string {
	const notes: string[] = [];
	if (summary.truncated) notes.push(t("diff.truncatedNote"));
	if (summary.untracked > 0) notes.push(t("diff.untrackedNote", { count: summary.untracked }));
	return notes.join(" · ");
}

function BranchRow() {
	const activeSessionId = useSessionsStore((s) => s.activeSessionId);
	const cwd = useSessionsStore(selectActiveCwd);
	const messages = useTranscriptStore((s) =>
		activeSessionId ? s.bySession[activeSessionId]?.messages : undefined,
	);
	const [branches, setBranches] = useState<string[]>([]);
	const [current, setCurrent] = useState<string | null>(null);
	const [open, setOpen] = useState(false);
	const hasContent = !!messages && messages.length > 0;

	// cwd 变化（切会话/切项目）即刷新；展开时也重拉一次（分支可能在终端被切走）
	// biome-ignore lint/correctness/useExhaustiveDependencies: open 是有意触发源——展开时重拉一次（分支可能在终端被切走）
	useEffect(() => {
		if (!cwd || !hasContent) return;
		let cancelled = false;
		void getPi()
			.listGitBranches({ cwd })
			.then((r) => {
				if (cancelled) return;
				setBranches(r.branches);
				setCurrent(r.current);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [cwd, hasContent, open]);

	// 点击外部关闭（Dropdown 同款）
	useEffect(() => {
		if (!open) return;
		const onPointerDown = (e: PointerEvent) => {
			const hit = e.target instanceof Element ? e.target.closest("[data-branch-row]") : null;
			if (!hit) setOpen(false);
		};
		window.addEventListener("pointerdown", onPointerDown);
		return () => window.removeEventListener("pointerdown", onPointerDown);
	}, [open]);

	if (!hasContent || !cwd || !current || branches.length === 0) return null;

	return (
		<div className="diff-side-branch" data-branch-row>
			<button
				type="button"
				className="diff-branch-btn"
				aria-expanded={open}
				title={current}
				onClick={() => setOpen((v) => !v)}
			>
				<span aria-hidden="true">⎇</span>
				<span className="diff-branch-name">{current}</span>
			</button>
			{open && (
				<div className="diff-branch-pop">
					{branches.map((branch) => {
						const isCurrent = branch === current;
						return (
							<div key={branch} className={`diff-branch-item${isCurrent ? " on" : ""}`} title={branch}>
								<span aria-hidden="true" className="diff-branch-dot" />
								<span className="diff-branch-itemname">{branch}</span>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
}

/**
 * 变更面板（右侧栏 changes tab 的内容，外壳与关闭由 PanelShell 负责）。
 * 两个视图：工作区（git 工作区对 HEAD 的真实改动）与按轮（本会话 edit/write 流水）。
 * 按轮次倒序分组（最近一轮在上）；chip 跳转 = stores/ui.ts 的 diffFocus →
 * 这里直接操作 DOM（开卡片 + 滚动定位 + 闪烁）。
 * 视图与范围放 store：切 tab / 关再开不丢用户选择。
 */
export function DiffSidebar() {
	const t = useT();
	const diffFocus = useUiStore((s) => s.diffFocus);
	const clearDiffFocus = useUiStore((s) => s.clearDiffFocus);
	const view = useUiStore((s) => s.diffView);
	const setView = useUiStore((s) => s.setDiffView);
	const scope = useUiStore((s) => s.diffScope);
	const setScope = useUiStore((s) => s.setDiffScope);
	const activeSessionId = useSessionsStore((s) => s.activeSessionId);
	const sessionCwd = useSessionsStore(selectActiveCwd);
	const messages = useTranscriptStore((s) =>
		activeSessionId ? s.bySession[activeSessionId]?.messages : undefined,
	);
	const turnChanges = useMemo(() => (messages ? deriveTurnChanges(messages) : EMPTY_TURNS), [messages]);
	// 面板只在它可见时挂载（RightPanel 负责），所以这里只按视图开关数据源
	const worktree = useWorktreeChanges({
		cwd: sessionCwd,
		sessionId: activeSessionId,
		enabled: view === "worktree",
	});
	const visibleTurns = useMemo(
		() => (scope === "latest" ? turnChanges.slice(-1) : turnChanges),
		[turnChanges, scope],
	);
	// 展示倒序：最近一轮在上
	const groups = useMemo(() => [...visibleTurns].reverse(), [visibleTurns]);
	const totalFiles = visibleTurns.reduce((s, tc) => s + tc.files.length, 0);
	const totalAdded = visibleTurns.reduce((s, tc) => s + tc.totalAdded, 0);
	const totalRemoved = visibleTurns.reduce((s, tc) => s + tc.totalRemoved, 0);
	const bodyRef = useRef<HTMLDivElement>(null);

	// chip → 侧栏跳转：目标只存在于按轮视图，先切视图再定位（目标不在当前分段时先切「全部」，effect 随 visibleTurns 变化重跑）
	useEffect(() => {
		if (!diffFocus) return;
		if (view !== "turns") {
			setView("turns");
			return;
		}
		const inScope = visibleTurns.some((tc) =>
			tc.files.some((f) => f.sections.some((s) => s.toolCallKey === diffFocus.sectionKey)),
		);
		if (!inScope) {
			setScope("all");
			return;
		}
		const el = bodyRef.current?.querySelector(`[data-section-key="${CSS.escape(diffFocus.sectionKey)}"]`);
		const card = el?.closest("details.diff-file-card");
		if (card instanceof HTMLDetailsElement && bodyRef.current) {
			card.open = true;
			const bodyEl = bodyRef.current;
			// 局部计算并平滑滚动 body 内部的 scrollTop，绝对不调用全局穿透的 card.scrollIntoView()，
			// 彻底杜绝侧栏在 translate3d 动画期间导致外层主窗口发生灾难性的横向 scrollLeft 漂移！
			const cardRect = card.getBoundingClientRect();
			const bodyRect = bodyEl.getBoundingClientRect();
			const targetTop =
				bodyEl.scrollTop + (cardRect.top - bodyRect.top) - bodyEl.clientHeight / 2 + card.clientHeight / 2;
			bodyEl.scrollTo({
				top: Math.max(0, targetTop),
				behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
			});
			card.classList.remove("jump-flash");
			void card.offsetWidth; // reflow 重播动画
			card.classList.add("jump-flash");
			setTimeout(() => card.classList.remove("jump-flash"), 1200);
		}
		// 严防外层主布局容器发生哪怕 1 像素的 scrollLeft 漂移，在此强制归零
		const appRoot = document.querySelector<HTMLElement>(".app-layout-root");
		if (appRoot && appRoot.scrollLeft !== 0) appRoot.scrollLeft = 0;
		clearDiffFocus();
	}, [diffFocus, visibleTurns, clearDiffFocus, view, setView, setScope]);

	return (
		<>
			<div className="rp-toolbar">
				<span className="diff-side-sum">
					{t("diff.filesSummary", {
						count: view === "worktree" ? worktree.summary.files : totalFiles,
					})}
					{" · "}
					<span className="turn-diff-added">
						+{view === "worktree" ? worktree.summary.added : totalAdded}
					</span>{" "}
					<span className="turn-diff-removed">
						−{view === "worktree" ? worktree.summary.removed : totalRemoved}
					</span>
				</span>
				<div className="diff-seg" role="tablist">
					<button
						type="button"
						className={view === "worktree" ? "on" : ""}
						onClick={() => setView("worktree")}
					>
						{t("diff.viewWorktree")}
					</button>
					<button type="button" className={view === "turns" ? "on" : ""} onClick={() => setView("turns")}>
						{t("diff.viewTurns")}
					</button>
				</div>
				{view === "worktree" && (
					<button
						type="button"
						className="rp-icon-btn"
						onClick={worktree.reload}
						title={t("diff.refresh")}
						aria-label={t("diff.refresh")}
					>
						<RefreshIcon />
					</button>
				)}
			</div>
			{view === "turns" && (
				<div className="rp-toolbar rp-toolbar-sub">
					<div className="diff-seg" role="tablist">
						<button type="button" className={scope === "all" ? "on" : ""} onClick={() => setScope("all")}>
							{t("diff.scopeAll")}
						</button>
						<button
							type="button"
							className={scope === "latest" ? "on" : ""}
							onClick={() => setScope("latest")}
						>
							{t("diff.scopeLatest")}
						</button>
					</div>
				</div>
			)}
			{view === "worktree" && (worktree.summary.untracked > 0 || worktree.summary.truncated) && (
				<div className="diff-side-note-row">
					<span className="diff-side-note">{worktreeNotes(worktree.summary, t)}</span>
				</div>
			)}
			<BranchRow />
			<div className="diff-side-scroll" ref={bodyRef}>
				{view === "worktree" ? (
					<WorktreeDiff
						cwd={sessionCwd}
						rows={worktree.rows}
						loading={worktree.loading}
						notGitRepo={worktree.notGitRepo}
						error={worktree.error}
						version={worktree.version}
					/>
				) : totalFiles === 0 ? (
					<div className="diff-side-empty">{t("diff.emptyTurns")}</div>
				) : (
					groups.map((tc, gi) => (
						<div className="diff-turn-group" key={tc.turnIndex}>
							<div className="diff-tg-head">
								<span className="diff-tg-title">{t("diff.turnLabel", { n: tc.turnIndex + 1 })}</span>
								<span className="diff-tg-sum">
									<span className="turn-diff-added">+{tc.totalAdded}</span>{" "}
									<span className="turn-diff-removed">−{tc.totalRemoved}</span>
								</span>
							</div>
							{tc.files.map((f, fi) => (
								<DiffFileCard
									key={`${tc.turnIndex}:${f.path}`}
									file={f}
									cwd={sessionCwd}
									/* 默认只展开「最近一轮组的第一张卡」，其余收起 */
									defaultOpen={gi === 0 && fi === 0}
								/>
							))}
						</div>
					))
				)}
			</div>
		</>
	);
}
