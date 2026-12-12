import { useRef, useState } from "react";
import { getPi } from "../../api";
import { useT } from "../../i18n";
import { useProjectsStore } from "../../stores/projects";
import { pushToast } from "../../stores/toasts";
import { CoffeeIcon, EditIcon, FolderIcon, FolderOpenIcon, MoreIcon, PinIcon } from "../icons";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { ContextMenu } from "../ui/ContextMenu";
import { revealCopy } from "../ui/FilePathMenu";
import type { MenuAnchor } from "../ui/place-menu";
import { EditProjectDialog } from "./EditProjectDialog";
import { ProjectHoverCard, useProjectHover } from "./ProjectHoverCard";
import { projectMenuItems } from "./ProjectMenu";

/**
 * 分组行（日常 / 每个项目共用）。
 * **图标表达状态（v7）**：项目 = 折叠 `FolderIcon` ↔ 展开 `FolderOpenIcon`（同源同风格，不再变 chevron → 不跳变）；
 * 日常 = 恒 `CoffeeIcon`（状态不由图标表达）。行末操作对齐 Codex：项目行 hover 出 «⋯» + 新会话，
 * 日常行 hover 只出新会话；按钮同时支持 focus-visible，不能成为纯鼠标入口。
 *
 * 行末按钮是行的**兄弟节点**（绝对定位浮在行右端）而不是嵌套 button——避免 button 套 button；
 * 菜单锚点用**指针点**（同 SessionRow 右键菜单），不然 placeMenu 会把按钮高度再算一遍、菜单掉到行下方左侧。
 * 「移除项目」走二次确认（ConfirmDialog，z-60 压过菜单）：菜单项 onSelect 先执行（开弹窗）、ContextMenu
 * 随后自己关闭，所以视觉上是「菜单消失 → 弹窗已在」；文案里的会话条数用 totalSessions（不受搜索影响）。
 *
 * 图标槽：folder/folder-open/咖啡/图钉/箭头都装在 **16×16 固定容器**里居中
 * （v6 定稿）：图标自身宽度不同曾把标题顶得左右跳，现在文字 x 恒定；会话行缩进 6+16+8=30 也不变。
 * 字号：项目名/日常名 14px/500（行高 34），见画板 E 的 v6 表。
 *
 * 项目悬停详情（对齐 Codex）：hover 300ms 弹 `ProjectHoverCard`（会话统计 / 目录 / 编辑项目入口），
 * 移开 200ms 收起（进入卡片则取消计时）。只服务项目行 —— 日常行没有目录、统计与项目管理语义；
 * 键盘可达性走 «⋯» 里的「编辑项目」，不靠 hover 也能改名。
 */
export function ProjectRow({
	label,
	kind,
	expanded,
	pinned = false,
	totalSessions = 0,
	onToggle,
	onNewSession,
	onTogglePin,
	onRemove,
	cwd,
	sessionIds = [],
}: {
	label: string;
	kind: "daily" | "project";
	/** 项目目录（给了才出「在文件管理器打开」） */
	cwd?: string;
	expanded: boolean;
	pinned?: boolean;
	/** 会话总数（只有项目组传）：移除确认文案里的真实条数 */
	totalSessions?: number;
	/** 项目下会话 id（只有项目组传）：悬停卡用它数「等待中 / 活跃」 */
	sessionIds?: readonly string[];
	onToggle: () => void;
	/** 在该分组 cwd 下打开全局唯一 draft；日常与项目都有 */
	onNewSession: () => void;
	/** 给了才渲染 «⋯»（项目行用于置顶/移除；日常没有项目管理菜单） */
	onTogglePin?: () => void;
	/** 给了才在 «⋯» 里出「移除项目」（日常不可移除） */
	onRemove?: () => void;
}) {
	const t = useT();
	const reveal = revealCopy(getPi().platform);
	const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
	const [confirming, setConfirming] = useState(false);
	const [editing, setEditing] = useState(false);
	const rowRef = useRef<HTMLButtonElement>(null);
	const cardRef = useRef<HTMLDivElement>(null);
	const renameProject = useProjectsStore((state) => state.renameProject);
	const togglePin = onTogglePin;
	const remove = onRemove;
	// 悬停卡只服务项目行（日常行没有目录与项目管理语义）
	const hover = useProjectHover(kind === "project" && !!cwd);
	const icon =
		kind === "daily" ? (
			<CoffeeIcon size={16} />
		) : expanded ? (
			<FolderOpenIcon size={16} />
		) : (
			<FolderIcon size={16} />
		);
	return (
		<div className="group/row relative">
			<button
				ref={rowRef}
				type="button"
				aria-expanded={expanded}
				title={label}
				className={`flex h-[34px] w-full items-center gap-2 rounded-[7px] px-1.5 pr-12 text-ui-14 text-ink-2 group-hover/row:bg-hover group-hover/row:text-ink ${
					expanded ? "text-ink" : ""
				}`}
				onClick={() => {
					hover.close();
					onToggle();
				}}
				onPointerEnter={(event) => {
					// 触屏/触控笔不弹卡：那里没有 hover 语义，会在点击前闪一下
					if (event.pointerType === "mouse") hover.scheduleOpen();
				}}
				onPointerLeave={() => hover.scheduleClose()}
			>
				<span className="grid h-4 w-4 shrink-0 place-items-center" aria-hidden="true">
					{icon}
				</span>
				<span className="min-w-0 flex-1 truncate text-left font-medium">{label}</span>
				{pinned && (
					<span className="grid h-4 w-4 shrink-0 place-items-center text-ink-faint" aria-hidden="true">
						<PinIcon size={12} />
					</span>
				)}
			</button>
			<div className="pointer-events-none absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition-opacity group-hover/row:pointer-events-auto group-hover/row:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
				{togglePin && (
					<button
						type="button"
						aria-label={t("sidebar.more")}
						className="flex h-5 w-5 items-center justify-center rounded-md text-ink-dim hover:bg-hover hover:text-ink focus-visible:text-ink"
						onClick={(e) => {
							// 锚在**指针点**：菜单落在点击处右下方（placeMenu 会在贴右缘时自动左翻）
							hover.close();
							setAnchor({ left: e.clientX, top: e.clientY, width: 0, height: 0 });
						}}
					>
						<MoreIcon size={14} />
					</button>
				)}
				<button
					type="button"
					aria-label={t("sidebar.newSessionInProject", { name: label })}
					className="flex h-5 w-5 items-center justify-center rounded-md text-ink-dim hover:bg-hover hover:text-ink focus-visible:text-ink"
					onClick={onNewSession}
				>
					<EditIcon size={14} />
				</button>
			</div>
			{anchor && togglePin && (
				<ContextMenu
					anchor={anchor}
					items={projectMenuItems(t, {
						pinned,
						onTogglePin: togglePin,
						onEdit: hover.eligible
							? () => {
									hover.close();
									setEditing(true);
								}
							: undefined,
						onReveal: cwd
							? () => {
									void getPi()
										.openPath({ target: cwd, cwd: null })
										.catch(() => pushToast("error", reveal.failed));
								}
							: undefined,
						revealLabel: cwd ? reveal.label : undefined,
						onRemove: remove ? () => setConfirming(true) : undefined,
					})}
					onClose={() => setAnchor(null)}
				/>
			)}
			{hover.open && cwd && rowRef.current && !editing && !confirming && (
				<ProjectHoverCard
					cwd={cwd}
					label={label}
					pinned={pinned}
					totalSessions={totalSessions}
					sessionIds={sessionIds}
					anchor={rowRef.current}
					cardRef={cardRef}
					onEdit={() => {
						hover.close();
						setEditing(true);
					}}
					onTogglePin={
						togglePin
							? () => {
									togglePin();
									// 置顶会重排项目顺序，行被挪走 → 卡跟着关（留着就会悬空）
									hover.close();
								}
							: undefined
					}
					onClose={hover.close}
					onKeepOpen={hover.cancel}
					onRelease={hover.scheduleClose}
					onFocus={hover.cancel}
					onBlur={(event) => {
						if (!event.currentTarget.contains(event.relatedTarget)) hover.scheduleClose();
					}}
				/>
			)}
			{editing && cwd && (
				<EditProjectDialog
					label={label}
					cwd={cwd}
					onCancel={() => setEditing(false)}
					onSave={(name) => {
						renameProject(cwd, name);
						setEditing(false);
					}}
					onRemove={
						remove
							? () => {
									setEditing(false);
									setConfirming(true);
								}
							: undefined
					}
				/>
			)}
			{confirming && remove && (
				<ConfirmDialog
					danger
					title={t("sidebar.removeProjectTitle", { name: label })}
					description={
						totalSessions > 0
							? t("sidebar.removeProjectDesc", { count: totalSessions })
							: t("sidebar.removeProjectDescEmpty")
					}
					confirmLabel={t("sidebar.removeProject")}
					cancelLabel={t("common.cancel")}
					onConfirm={() => {
						setConfirming(false);
						remove();
					}}
					onCancel={() => setConfirming(false)}
				/>
			)}
		</div>
	);
}
