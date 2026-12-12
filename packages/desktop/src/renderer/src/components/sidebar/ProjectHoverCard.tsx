import {
	type FocusEventHandler,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { useT } from "../../i18n";
import { useTranscriptStore } from "../../stores/transcript";
import { FolderIcon, GearIcon, SessionChatIcon } from "../icons";
import { positionSessionHoverCard, type SessionHoverPosition } from "./session-hover-position";

/** 项目卡宽 380：要放得下完整窗口路径（`C:\Users\…\Percho-message-test`；路径行 11px mono） */
export const PROJECT_HOVER_WIDTH = 380;
/** 悬停开/关计时，与会话卡一致（悬停 300ms 出、移开 200ms 收） */
const OPEN_DELAY = 300;
const CLOSE_DELAY = 200;

/**
 * 项目行悬停计时（开关状态 + 计时器，纯 UI 状态机）：悬停 300ms 出卡，移开 200ms 收起，
 * 进入卡片/卡片内聚焦取消关闭计时。`eligible=false`（日常行）时永不打开。
 * 单独抽出来是为了让 `ProjectRow` 只管渲染，不把三段计时逻辑摊在行里。
 */
export function useProjectHover(eligible: boolean) {
	const [open, setOpen] = useState(false);
	const openTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const cancel = useCallback(() => {
		clearTimeout(openTimer.current);
		openTimer.current = undefined;
		clearTimeout(closeTimer.current);
		closeTimer.current = undefined;
	}, []);
	const scheduleOpen = useCallback(() => {
		if (!eligible) return;
		cancel();
		openTimer.current = setTimeout(() => {
			openTimer.current = undefined;
			setOpen(true);
		}, OPEN_DELAY);
	}, [cancel, eligible]);
	const scheduleClose = useCallback(() => {
		clearTimeout(openTimer.current);
		openTimer.current = undefined;
		clearTimeout(closeTimer.current);
		closeTimer.current = setTimeout(() => {
			closeTimer.current = undefined;
			setOpen(false);
		}, CLOSE_DELAY);
	}, []);
	const close = useCallback(() => {
		cancel();
		setOpen(false);
	}, [cancel]);
	// 卸载（切项目/折叠侧栏）时不能留着计时器把已卸载的组件叫醒
	useEffect(
		() => () => {
			clearTimeout(openTimer.current);
			clearTimeout(closeTimer.current);
		},
		[],
	);
	return { open, eligible, scheduleOpen, scheduleClose, cancel, close };
}

/**
 * 项目运行时统计（与 `useSessionStatus` 同一优先级）：有审批/对话等待才算「等待中」，
 * 否则工作中才算「活跃」—— 同一会话不重复计两个数（审批时 agent 通常仍在 active）。
 * 只统计内存里真实的运行态；未加载的历史会话没有任何状态可推断，不计入。
 */
export function countProjectSessions(
	bySession: Record<
		string,
		{ pendingPermissions: unknown[]; pendingDialogs: unknown[]; agentActive: boolean }
	>,
	sessionIds: readonly string[],
): { attention: number; working: number } {
	let attention = 0;
	let working = 0;
	for (const id of sessionIds) {
		const entry = bySession[id];
		if (!entry) continue;
		if (entry.pendingPermissions.length > 0 || entry.pendingDialogs.length > 0) attention += 1;
		else if (entry.agentActive) working += 1;
	}
	return { attention, working };
}

/**
 * 项目详情卡（对齐 Codex 的项目悬停）：名称 + 会话统计 + 目录 + 「编辑项目」入口。
 * 只做展示与跳转，不持有开关状态（打开/关闭计时在 `ProjectRow`），也不读项目列表 —— 数据全由行传入。
 * 位置与会话卡共用 `positionSessionHoverCard`（右侧优先、贴边左翻），视觉同用无边框 `shadow-pop`。
 */
export function ProjectHoverCard({
	cwd,
	label,
	pinned,
	totalSessions,
	sessionIds,
	anchor,
	cardRef,
	onEdit,
	/** 给了才出右上角置顶按钮（点=置顶/取消置顶） */
	onTogglePin,
	onClose,
	onKeepOpen,
	onRelease,
	onFocus,
	onBlur,
}: {
	cwd: string;
	label: string;
	pinned: boolean;
	/** 项目下会话总数（不受搜索过滤） */
	totalSessions: number;
	/** 该项目当前投影里的会话 id：只用来数运行态 */
	sessionIds: readonly string[];
	anchor: HTMLButtonElement;
	cardRef: RefObject<HTMLDivElement | null>;
	onEdit: () => void;
	/** 置顶/取消置顶：与 «⋯» 菜单同一个动作 */
	onTogglePin?: () => void;
	onClose: () => void;
	/** 指针/焦点进入卡片：取消关闭计时 */
	onKeepOpen: () => void;
	/** 指针/焦点离开卡片：开始关闭计时 */
	onRelease: () => void;
	onFocus: FocusEventHandler<HTMLDivElement>;
	onBlur: FocusEventHandler<HTMLDivElement>;
}) {
	const t = useT();
	// selector 必须返回原始值（每次新对象会无限重渲染），故拼成 `等待:活跃` 再拆。
	const counts = useTranscriptStore((store) => {
		const { attention, working } = countProjectSessions(store.bySession, sessionIds);
		return `${attention}:${working}`;
	});
	const [rawAttention, rawWorking] = counts.split(":");
	const attention = Number(rawAttention) || 0;
	const working = Number(rawWorking) || 0;

	const [position, setPosition] = useState<SessionHoverPosition | null>(null);
	useLayoutEffect(() => {
		const element = cardRef.current;
		if (!element) return;
		const measure = () => {
			const next = positionSessionHoverCard(
				anchor.getBoundingClientRect(),
				{ width: PROJECT_HOVER_WIDTH, height: element.getBoundingClientRect().height },
				{ width: window.innerWidth, height: window.innerHeight },
				PROJECT_HOVER_WIDTH,
			);
			setPosition((before) =>
				before &&
				before.x === next.x &&
				before.y === next.y &&
				before.width === next.width &&
				before.maxHeight === next.maxHeight &&
				before.side === next.side
					? before
					: next,
			);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, [anchor, cardRef]);

	// 卡是 Portal（不在行子树里）：滚动、点外部、Esc 都要自己收；点行本身交给行的开关，避免打架。
	useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			const node = event.target;
			if (!(node instanceof Node)) return;
			if (cardRef.current?.contains(node) || anchor.contains(node)) return;
			onClose();
		};
		const onScroll = (event: Event) => {
			if (event.target instanceof Node && cardRef.current?.contains(event.target)) return;
			onClose();
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			const returnFocus = cardRef.current?.contains(document.activeElement);
			onClose();
			if (returnFocus) anchor.focus({ preventScroll: true });
			event.preventDefault();
			event.stopPropagation();
		};
		window.addEventListener("pointerdown", onPointerDown, true);
		window.addEventListener("scroll", onScroll, true);
		window.addEventListener("resize", onClose);
		window.addEventListener("blur", onClose);
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("pointerdown", onPointerDown, true);
			window.removeEventListener("scroll", onScroll, true);
			window.removeEventListener("resize", onClose);
			window.removeEventListener("blur", onClose);
			window.removeEventListener("keydown", onKeyDown, true);
		};
	}, [anchor, cardRef, onClose]);

	return createPortal(
		<div
			ref={cardRef}
			role="dialog"
			aria-modal="false"
			aria-label={label}
			tabIndex={-1}
			draggable={false}
			data-project-hover-card=""
			data-side={position?.side}
			className="no-drag fixed z-30 select-text overflow-x-hidden rounded-xl bg-surface px-3.5 py-3 text-ink shadow-pop"
			style={{
				left: position?.x ?? 0,
				top: position?.y ?? 0,
				width: position?.width ?? `min(${PROJECT_HOVER_WIDTH}px, calc(100vw - 16px))`,
				maxHeight: position?.maxHeight ?? "calc(100vh - 16px)",
				visibility: position ? "visible" : "hidden",
			}}
			onPointerEnter={onKeepOpen}
			onPointerLeave={onRelease}
			onFocus={onFocus}
			onBlur={onBlur}
		>
			<div className="flex items-start gap-2">
				<h2 className="min-w-0 flex-1 truncate text-ui-15 font-medium text-ink">{label}</h2>
				{onTogglePin && (
					<button
						type="button"
						aria-label={pinned ? t("sidebar.unpin") : t("sidebar.pin")}
						aria-pressed={pinned}
						className={`-mt-0.5 -mr-1 grid size-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-hover ${
							pinned ? "text-ink-2" : "text-ink-faint hover:text-ink-2"
						}`}
						onClick={onTogglePin}
					>
						{/* 细线图钉（对齐 Codex）：不用全局实心 PinIcon —— 那个是菜单/行尾的 13px 实心款，
						    放大到卡头上过于抢眼 */}
						<svg
							width="14"
							height="14"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							strokeWidth={1.5}
							strokeLinecap="round"
							strokeLinejoin="round"
							aria-hidden="true"
						>
							<g transform="rotate(45 12 12)">
								<path d="M12 17v5" />
								<path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
							</g>
						</svg>
					</button>
				)}
			</div>
			<p className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5 text-ui-12 text-ink-faint">
				{/* 统计行图标：对话气泡 = 会话数（对齐 Codex，不是空心圆） */}
				<SessionChatIcon size={12} className="shrink-0 text-ink-dim" />
				<span className="shrink-0">{t("projectHover.chatCount", { count: totalSessions })}</span>
				{attention > 0 && (
					<>
						<span aria-hidden="true">·</span>
						<span className="shrink-0">{t("projectHover.attentionCount", { count: attention })}</span>
					</>
				)}
				{working > 0 && (
					<>
						<span aria-hidden="true">·</span>
						<span className="shrink-0">{t("projectHover.workingCount", { count: working })}</span>
					</>
				)}
			</p>
			<div className="fade-rule mt-2.5" aria-hidden="true" />
			<p className="mt-2 flex min-w-0 items-center gap-2 text-ui-11 text-ink-dim">
				<FolderIcon size={12} className="shrink-0 text-ink-dim" />
				{/* 完整窗口路径（不折叠成 ~）：项目卡是全局唯一展示目录的地方，按 Codex 原样给。
				    用 11px UI 字体而非 mono：`C:\Users\{user}\Desktop\{长项目名}` 在等宽下发得超过卡宽。 */}
				<span className="min-w-0 flex-1 truncate">{cwd}</span>
			</p>
			<div className="fade-rule mt-2" aria-hidden="true" />
			<button
				type="button"
				className="-mx-1.5 mt-1.5 flex h-8 w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 text-left text-ui-13 text-ink-2 transition-colors hover:bg-hover hover:text-ink"
				onClick={onEdit}
			>
				<GearIcon size={13} className="shrink-0 text-ink-faint" />
				<span className="truncate">{t("sidebar.editProject")}</span>
			</button>
		</div>,
		document.body,
	);
}
