import type { SessionMeta } from "@percho/shared";
import { useMemo, useState } from "react";
import { getPi } from "../../api";
import { useT } from "../../i18n";
import { searchSessions } from "../../lib/session-search";
import { useProjectsStore } from "../../stores/projects";
import { pushToast } from "../../stores/toasts";
import { sessionTitle } from "../session/session-status";
import { ConfirmDialog } from "../ui/ConfirmDialog";

/**
 * 设置里的「已归档会话」管理页（对齐上游 `ArchivedChatsPanel` 的核心能力）。
 *
 * 与侧栏「已归档」分区的分工：侧栏是**快速入口**（看一眼/点开/右键取消归档），
 * 这里是**集中管理**（搜索、逐条恢复、逐条删除）。日常浏览不该被管理操作污染，所以独立成页。
 *
 * 不打开会话：这里只做管理，避免误点把几十个归档会话全加载进内存。
 */
export function ArchivedChatsPanel() {
	const t = useT();
	const allSessions = useProjectsStore((s) => s.allSessions);
	const load = useProjectsStore((s) => s.load);
	const deleteSession = useProjectsStore((s) => s.deleteSession);
	const [query, setQuery] = useState("");
	const [deleting, setDeleting] = useState<SessionMeta | null>(null);

	const archived = useMemo(() => allSessions.filter((s) => s.archived === true), [allSessions]);

	// 搜索框为空时按最近活动排序列出全部归档；有查询时复用全局搜索的分档逻辑
	const rows = useMemo(() => {
		const titleOf = (session: SessionMeta) =>
			sessionTitle(session, t("projects.untitled"), t("projects.daily"));
		if (query.trim() === "") {
			return [...archived]
				.sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0))
				.map((session) => ({ session }));
		}
		return searchSessions(archived, query, { titleOf });
	}, [archived, query, t]);

	const restore = async (session: SessionMeta) => {
		try {
			await getPi().archiveSession({ sessionId: session.sessionId, archived: false });
			await load();
		} catch {
			pushToast("error", "settings.archived.restoreFailed");
		}
	};

	return (
		<div className="flex flex-col gap-3">
			<div>
				<h2 className="text-ui-14 font-medium text-ink">{t("settings.archived.title")}</h2>
				<p className="mt-1 text-ui-12 leading-relaxed text-ink-faint">{t("settings.archived.desc")}</p>
			</div>

			<input
				className="h-9 w-full rounded-lg bg-hover px-3 text-ui-13 text-ink outline-none placeholder:text-ink-faint"
				placeholder={t("settings.archived.searchPlaceholder")}
				value={query}
				onChange={(event) => setQuery(event.target.value)}
				aria-label={t("settings.archived.searchPlaceholder")}
			/>

			{archived.length === 0 ? (
				<p className="py-6 text-ui-13 text-ink-faint">{t("settings.archived.empty")}</p>
			) : rows.length === 0 ? (
				<p className="py-6 text-ui-13 text-ink-faint">{t("settings.archived.noMatch")}</p>
			) : (
				<ul className="flex flex-col gap-1">
					{rows.map(({ session }) => (
						<li
							key={session.sessionId}
							className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-hover"
						>
							<div className="flex min-w-0 flex-1 flex-col">
								<span className="truncate text-ui-13 text-ink">
									{sessionTitle(session, t("projects.untitled"), t("projects.daily"))}
								</span>
								<span className="truncate text-ui-11 text-ink-faint">{session.cwd ?? ""}</span>
							</div>
							<button
								type="button"
								className="shrink-0 rounded-md px-2 py-1 text-ui-11 text-ink-2 transition-colors hover:bg-surface hover:text-ink"
								onClick={() => void restore(session)}
							>
								{t("settings.archived.restore")}
							</button>
							<button
								type="button"
								className="shrink-0 rounded-md px-2 py-1 text-ui-11 text-err transition-colors hover:bg-surface"
								onClick={() => setDeleting(session)}
							>
								{t("sessionMenu.delete")}
							</button>
						</li>
					))}
				</ul>
			)}

			{deleting && (
				<ConfirmDialog
					title={t("sessionMenu.deleteTitle")}
					description={t("sessionMenu.deleteDesc")}
					confirmLabel={t("sessionMenu.delete")}
					cancelLabel={t("common.cancel")}
					danger
					onCancel={() => setDeleting(null)}
					onConfirm={() => {
						const target = deleting;
						setDeleting(null);
						void (async () => {
							const ok = await deleteSession(target);
							if (!ok) pushToast("error", "sessionMenu.deleteFailed");
						})();
					}}
				/>
			)}
		</div>
	);
}
