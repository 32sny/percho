import { type PatchHunk, parsePatch, patchTruncation, type TurnFileChange } from "@percho/shared";
import { type CSSProperties, Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n";
import { MoreIcon } from "../icons";
import { FilePathMenu } from "../ui/FilePathMenu";
import { anchorOfElement, type MenuAnchor } from "../ui/place-menu";

/** 单卡 diff 超过此行数先折叠（「展开全部」按钮兜底），防长 diff 一次渲染刷屏 */
const COLLAPSE_LINES = 120;

/** diff 行（双 gutter 行号 + 符号列）；--i 供 stagger 进入动画延迟 */
function DiffLine({
	oldNo,
	newNo,
	kind,
	text,
	index,
}: {
	oldNo: number | null;
	newNo: number | null;
	kind: "ctx" | "add" | "del";
	text: string;
	index: number;
}) {
	const sign = kind === "add" ? "+" : kind === "del" ? "−" : " ";
	return (
		<div className={`diff-line diff-line-${kind}`} style={{ "--i": index } as CSSProperties}>
			<span className="diff-g">{oldNo ?? ""}</span>
			<span className="diff-g">{newNo ?? ""}</span>
			<span className="diff-code">
				{sign} {text}
			</span>
		</div>
	);
}

/** edit 段：unified patch 结构化渲染；解析失败（空 hunks）回退纯文本 pre */
function PatchView({ patch }: { patch: string }) {
	const t = useT();
	const hunks = useMemo(() => parsePatch(patch), [patch]);
	/** 后端截断标记：必须单独说，不能当 ctx 行渲染成假行号 */
	const truncatedChars = useMemo(() => patchTruncation(patch), [patch]);
	const [expanded, setExpanded] = useState(false);

	// 拍平成「hunk 头 / 行」序列并统一编号（stagger 的 --i），折叠按条数截断
	const flat = useMemo(() => {
		const out: ({ type: "hunk"; hunk: PatchHunk } | { type: "line"; hunk: PatchHunk; lineIndex: number })[] =
			[];
		for (const hunk of hunks) {
			out.push({ type: "hunk", hunk });
			hunk.lines.forEach((_, lineIndex) => {
				out.push({ type: "line", hunk, lineIndex });
			});
		}
		return out;
	}, [hunks]);

	if (hunks.length === 0) {
		return <pre className="diff-fallback">{patch}</pre>;
	}
	const overflow = flat.length - COLLAPSE_LINES;
	const visible = !expanded && overflow > 0 ? flat.slice(0, COLLAPSE_LINES) : flat;
	return (
		<>
			<div className="diff-table">
				{visible.map((entry, i) =>
					entry.type === "hunk" ? (
						<div key={`h${entry.hunk.oldStart}`} className="diff-hunk" style={{ "--i": i } as CSSProperties}>
							{entry.hunk.header}
						</div>
					) : (
						(() => {
							const ln = entry.hunk.lines[entry.lineIndex];
							if (!ln) return null;
							return (
								<DiffLine
									/* 行号对（oldNo/newNo）数据派生且 patch 内唯一：比数组下标更稳的 key */
									key={`l${ln.oldNo ?? "a"}-${ln.newNo ?? "d"}`}
									oldNo={ln.oldNo}
									newNo={ln.newNo}
									kind={ln.kind}
									text={ln.text}
									index={i}
								/>
							);
						})()
					),
				)}
			</div>
			{truncatedChars !== null && (
				<div className="diff-truncated">{t("diff.patchTruncated", { chars: truncatedChars })}</div>
			)}
			{!expanded && overflow > 0 && (
				<button type="button" className="diff-more" onClick={() => setExpanded(true)}>
					{t("diff.expandMore", { lines: overflow })}
				</button>
			)}
		</>
	);
}

/** write 段：无改前内容，全量 + 行伪 diff（口径差异已在 spec 确认） */
function WriteView({ content }: { content: string }) {
	const t = useT();
	const [expanded, setExpanded] = useState(false);
	const lines = useMemo(() => content.split("\n"), [content]);
	const overflow = lines.length - COLLAPSE_LINES;
	const visible = !expanded && overflow > 0 ? lines.slice(0, COLLAPSE_LINES) : lines;
	return (
		<>
			<div className="diff-table">
				{visible.map((text, i) => (
					/* biome-ignore lint/suspicious/noArrayIndexKey: write 伪 diff 是静态只增列表，下标即稳定标识 */
					<DiffLine key={i} oldNo={null} newNo={i + 1} kind="add" text={text} index={i} />
				))}
			</div>
			{!expanded && overflow > 0 && (
				<button type="button" className="diff-more" onClick={() => setExpanded(true)}>
					{t("diff.expandMore", { lines: overflow })}
				</button>
			)}
		</>
	);
}

/** 工作区视图按需取到的单文件 patch（已跟踪/未跟踪同一条管道；二进制没有行数） */
export interface WorktreeFilePatch {
	patch: string | null;
	added: number | null;
	removed: number | null;
	binary?: boolean;
}

/** 工作区卡片的体：展开后才取 patch，三态（加载中 / 失败 / 内容）集中在这里，不吃主组件的圈复杂度 */
function WorktreeCardBody({
	loaded,
	loading,
	failed,
}: {
	loaded: WorktreeFilePatch | null;
	loading: boolean;
	failed: boolean;
}) {
	const t = useT();
	if (loaded) {
		return loaded.patch ? (
			<PatchView patch={loaded.patch} />
		) : (
			<div className="diff-side-empty">{loaded.binary ? t("diff.binary") : t("diff.noTextDiff")}</div>
		);
	}
	if (failed) return <div className="diff-side-empty">{t("diff.loadFailed")}</div>;
	return <div className="diff-side-empty">{loading ? t("diff.loading") : null}</div>;
}

/** 工作区视图下卡片的按需加载描述（按轮视图没有它：patch 已在 sections 里） */
export interface WorktreeCardSource {
	/** 首次展开时才拉本文件 patch（一次 git 调用） */
	loadPatch: () => Promise<WorktreeFilePatch>;
	/** 刷新代次：变化时已展开的卡重取，避免刷新后还显示上一版差异 */
	version: number;
	/** 展开前行数是否已知（未跟踪文件要等 patch 回来才算得出） */
	statsKnown: boolean;
}

/**
 * 文件卡片（手风琴）：头部 = mono path + 增删统计 + chevron；体 = sections 逐个渲染
 * （同轮同文件多次 edit 为多段，段间细分割线）。
 * <details> 非受控（drawer-details 抽屉动画）；内容体每次展开重挂（key=openCount）让行 stagger 重播。
 * chip 跳转由 DiffSidebar 直接操作 DOM（open=true + 局部滚动 + jump-flash），不经 props。
 */
export function DiffFileCard({
	file,
	defaultOpen,
	cwd,
	worktree,
}: {
	file: TurnFileChange;
	defaultOpen: boolean;
	/** 会话工作目录（相对路径解析基准） */
	cwd: string | null;
	/** 来自工作区视图时给这份描述；不给就是按轮视图 */
	worktree?: WorktreeCardSource;
}) {
	// 下文用局部名保持可读；三个字段同属「工作区模式」，合成一个 prop 后语义才显式
	const loadPatch = worktree?.loadPatch;
	const loadToken = worktree?.version ?? 0;
	const statsKnown = worktree?.statsKnown ?? true;
	const ref = useRef<HTMLDetailsElement>(null);
	const [openCount, setOpenCount] = useState(0);
	const [worktreePatch, setWorktreePatch] = useState<WorktreeFilePatch | null>(null);
	const [patchLoading, setPatchLoading] = useState(false);
	const [patchError, setPatchError] = useState(false);
	/** 已按哪一代取过：loadPatch 是内联闭包每渲染换引用，用代次而非函数身份去重 */
	const loadedToken = useRef<number | null>(null);
	/** 文件卡头部右键/「⋯」菜单锚点（null = 关闭） */
	const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);

	// 非受控初值：挂载后补 open（不能用 open prop——React 重渲染会覆盖用户/程序的 DOM 侧切换）
	// biome-ignore lint/correctness/useExhaustiveDependencies: 仅挂载时应用一次初值
	useEffect(() => {
		if (defaultOpen && ref.current) ref.current.open = true;
	}, []);

	// 首次展开才取 patch；面板刷新（loadToken 变化）时已展开的卡跟着重取。
	// 失败只在本卡提示，不自动重试（避免一次权限/网络问题刷出一堆 git 进程），手动刷新可重试。
	useEffect(() => {
		if (!loadPatch || openCount === 0) return;
		if (loadedToken.current === loadToken) return;
		loadedToken.current = loadToken;
		setPatchLoading(true);
		loadPatch()
			.then((next) => {
				setWorktreePatch(next);
				setPatchError(false);
			})
			.catch(() => setPatchError(true))
			.finally(() => setPatchLoading(false));
	}, [loadPatch, openCount, loadToken]);

	// 工作区视图：展开前用聚合统计（未跟踪文件为空）；展开后用本文件真实行数
	const statsSource = loadPatch
		? (worktreePatch ?? (statsKnown ? { added: file.added, removed: file.removed } : null))
		: { added: file.added, removed: file.removed };
	const showStats = statsSource !== null && (statsSource.added !== null || statsSource.removed !== null);

	return (
		<details
			ref={ref}
			className="diff-file-card drawer-details"
			data-section-key={file.sections[0]?.toolCallKey}
			onToggle={(e) => {
				if (e.currentTarget.open) setOpenCount((c) => c + 1);
			}}
		>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: <summary> 本身就是 details 的交互头（左键折叠），右键菜单是附加入口 */}
			<summary
				className="diff-file-head [&::-webkit-details-marker]:hidden"
				onContextMenu={(e) => {
					e.preventDefault();
					setMenuAnchor(anchorOfElement(e.currentTarget));
				}}
			>
				<svg
					width="12"
					height="12"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.8"
					strokeLinecap="round"
					className="diff-file-icon"
					aria-hidden="true"
				>
					<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
					<path d="M14 2v6h6" />
				</svg>
				<span className="diff-file-path" title={file.path}>
					{/* LRM 前缀：RTL 截断时防路径开头的 "/" 被 bidi 算法甩到行尾 */}
					{`\u200e${file.path}`}
				</span>
				{showStats && statsSource && (
					<span className="turn-diff-stat">
						<span className="turn-diff-added">+{statsSource.added ?? 0}</span>{" "}
						<span className="turn-diff-removed">−{statsSource.removed ?? 0}</span>
					</span>
				)}
				{/* hover 浮出的「⋯」：右键的可发现入口，与右键共用同一菜单（左键折叠仍是卡片主操作） */}
				<span
					className="diff-file-more"
					aria-hidden="true"
					onClick={(e) => {
						e.preventDefault();
						e.stopPropagation();
						setMenuAnchor(anchorOfElement(e.currentTarget));
					}}
				>
					<MoreIcon />
				</span>
				<span className="diff-file-chev" aria-hidden="true">
					<svg
						width="11"
						height="11"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						strokeWidth="2.2"
						strokeLinecap="round"
						aria-hidden="true"
					>
						<path d="m9 6 6 6-6 6" />
					</svg>
				</span>
			</summary>
			<div className="diff-card-body" key={openCount}>
				{loadPatch ? (
					openCount === 0 ? null : (
						<WorktreeCardBody loaded={worktreePatch} loading={patchLoading} failed={patchError} />
					)
				) : (
					file.sections.map((sec, i) => (
						<Fragment key={sec.toolCallKey}>
							{i > 0 && <div className="diff-section-sep" aria-hidden="true" />}
							{sec.kind === "edit" && sec.patch ? (
								<PatchView patch={sec.patch} />
							) : (
								<WriteView content={sec.content ?? ""} />
							)}
						</Fragment>
					))
				)}
			</div>
			{menuAnchor && (
				<FilePathMenu target={file.path} cwd={cwd} anchor={menuAnchor} onClose={() => setMenuAnchor(null)} />
			)}
		</details>
	);
}
