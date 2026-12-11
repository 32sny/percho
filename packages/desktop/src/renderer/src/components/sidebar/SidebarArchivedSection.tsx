import { useState } from "react";
import { useT } from "../../i18n";
import type { SidebarSession } from "../../lib/sidebar-groups";
import { hasMoreSessions, visibleSessions } from "../../lib/sidebar-visible-count";
import { useProjectsStore } from "../../stores/projects";
import { ChevronDownIcon } from "../icons";
import { useSessionMenu } from "./SessionMenu";
import { SidebarSessionList } from "./SidebarSessionList";

/**
 * 侧栏「已归档」分区：默认折叠，只在有归档会话时出现。
 *
 * 与项目分组同一套分页（6 + 16 × n）与右键菜单，只是不参与项目归组——
 * 归档的语义是「从日常视野里收起来，但还能找回来」，不是删除。
 */
export function SidebarArchivedSection({ sessions }: { sessions: readonly SidebarSession[] }) {
	const t = useT();
	const openSession = useProjectsStore((s) => s.openSession);
	const sessionMenu = useSessionMenu();
	const [expanded, setExpanded] = useState(false);
	const [moreClicks, setMoreClicks] = useState(0);

	if (sessions.length === 0) return null;

	return (
		<section className="mt-1 flex flex-col">
			<button
				type="button"
				className="flex h-[34px] w-full items-center gap-2 rounded-[7px] px-1.5 text-ui-12 font-medium text-ink-dim transition-colors hover:bg-hover hover:text-ink"
				onClick={() => setExpanded((prev) => !prev)}
				aria-expanded={expanded}
			>
				<span className="grid h-4 w-4 shrink-0 place-items-center">
					<ChevronDownIcon />
				</span>
				<span className="min-w-0 flex-1 truncate text-left">{t("sidebar.archived")}</span>
				<span className="shrink-0 text-ink-faint">{sessions.length}</span>
			</button>
			{expanded && (
				<div className="pl-2">
					<SidebarSessionList
						sessions={visibleSessions(sessions, moreClicks)}
						activeSessionId={null}
						emptyLabel={t("sidebar.noSessions")}
						showMoreLabel={t("sidebar.showMore")}
						hasMore={hasMoreSessions(sessions.length, moreClicks)}
						onShowMore={() => setMoreClicks((prev) => prev + 1)}
						onSelect={(session) => void openSession(session)}
						onContextMenu={(session, anchor) => sessionMenu.open(session, anchor)}
					/>
				</div>
			)}
			{sessionMenu.element}
		</section>
	);
}
