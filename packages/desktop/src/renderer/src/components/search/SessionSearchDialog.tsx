import type { SessionMeta } from "@percho/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n";
import { moveSelection, searchSessions } from "../../lib/session-search";
import { useProjectsStore } from "../../stores/projects";
import { sessionTitle } from "../session/session-status";

/**
 * 跨项目会话搜索对话框（Ctrl/⌘+K）。
 *
 * 与侧栏内联搜索的分工：侧栏是「在当前视图里逐组过滤」，这里是**全局检索 + 相关度排序**，
 * 适合记得标题但忘了在哪个项目的场景。已从侧栏移除的项目不参与搜索（与移除语义一致）。
 */
export function SessionSearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
	const t = useT();
	const allSessions = useProjectsStore((s) => s.allSessions);
	const hiddenProjects = useProjectsStore((s) => s.hiddenProjects);
	const openSession = useProjectsStore((s) => s.openSession);
	const [query, setQuery] = useState("");
	const [selected, setSelected] = useState(0);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const listRef = useRef<HTMLUListElement | null>(null);

	const hits = useMemo(
		() =>
			searchSessions(allSessions, query, {
				titleOf: (session: SessionMeta) => sessionTitle(session, t("projects.untitled"), t("projects.daily")),
				hiddenProjects,
			}),
		[allSessions, query, hiddenProjects, t],
	);

	// 每次打开重置输入与选中；关闭时释放焦点
	useEffect(() => {
		if (!open) return;
		setQuery("");
		setSelected(0);
		inputRef.current?.focus();
	}, [open]);

	// 结果变化后把选中项拉回范围（搜索会实时改变列表长度）
	useEffect(() => {
		setSelected((prev) => (hits.length === 0 ? 0 : Math.min(prev, hits.length - 1)));
	}, [hits.length]);

	// 选中项滚动入视：键盘上下移动时不能跑出可视区
	useEffect(() => {
		const el = listRef.current?.children[selected] as HTMLElement | undefined;
		el?.scrollIntoView({ block: "nearest" });
	}, [selected]);

	if (!open) return null;

	const pick = (session: SessionMeta) => {
		onClose();
		void openSession(session);
	};

	return (
		<div className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh]" role="dialog" aria-modal>
			<div className="w-[560px] overflow-hidden rounded-xl bg-surface shadow-pop">
				<div className="px-4 pt-3 pb-2">
					<input
						ref={inputRef}
						className="w-full bg-transparent text-ui-14 text-ink outline-none placeholder:text-ink-faint"
						placeholder={t("searchDialog.placeholder")}
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Escape") {
								onClose();
								return;
							}
							if (event.key === "ArrowDown") {
								event.preventDefault();
								setSelected((prev) => moveSelection(prev, 1, hits.length));
								return;
							}
							if (event.key === "ArrowUp") {
								event.preventDefault();
								setSelected((prev) => moveSelection(prev, -1, hits.length));
								return;
							}
							if (event.key === "Enter") {
								const hit = hits[selected];
								if (hit) pick(hit.session);
							}
						}}
						aria-label={t("searchDialog.placeholder")}
					/>
				</div>
				<div className="h-px bg-border" />
				{query.trim() === "" ? (
					<p className="px-4 py-6 text-ui-13 text-ink-faint">{t("searchDialog.hint")}</p>
				) : hits.length === 0 ? (
					<p className="px-4 py-6 text-ui-13 text-ink-faint">{t("searchDialog.empty")}</p>
				) : (
					<ul ref={listRef} className="max-h-[52vh] overflow-y-auto p-1 thin-scrollbar">
						{hits.map((hit, index) => (
							<li key={hit.session.sessionId}>
								<button
									type="button"
									className={`flex w-full flex-col gap-0.5 rounded-lg px-3 py-2 text-left transition-colors hover:bg-hover ${
										index === selected ? "bg-hover" : ""
									}`}
									onClick={() => pick(hit.session)}
									onMouseEnter={() => setSelected(index)}
								>
									<span className="truncate text-ui-13 text-ink">
										{sessionTitle(hit.session, t("projects.untitled"), t("projects.daily"))}
									</span>
									<span className="truncate text-ui-11 text-ink-faint">{hit.session.cwd ?? ""}</span>
								</button>
							</li>
						))}
					</ul>
				)}
				<div className="px-4 py-2 text-ui-11 text-ink-faint">{t("searchDialog.footer")}</div>
			</div>
		</div>
	);
}
