import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "../../i18n";
import { pathLastSegment } from "../../lib/path-display";
import { CloseIcon, FolderIcon } from "../icons";

/**
 * 「编辑项目」弹窗（对齐 Codex 的项目编辑面板）：改名 + 源文件夹 + 移除本地项目。
 *
 * 范围约束（与项目模型一致，不假装支持）：项目 = 单个 cwd，源文件夹只读展示当前目录，
 * 不提供「添加文件夹」—— 多文件夹需要项目实体与会话归属，当前数据模型没有。
 * 改名只改显示名（`stores/projects.ts` 的 projectNames），磁盘目录与所有会话路径不动。
 * 「移除本地项目」复用既有隐藏语义（会话历史、草稿、文件都不动），二次确认仍由调用方弹。
 */
export function EditProjectDialog({
	label,
	cwd,
	onCancel,
	onSave,
	onRemove,
}: {
	/** 当前显示名（已改过名则是最新覆盖值） */
	label: string;
	/** 项目目录：源文件夹展示与保存回写都用它 */
	cwd: string;
	onCancel: () => void;
	/** 提交新名字（空白 = 清除覆盖，回到目录末级名） */
	onSave: (name: string) => void;
	/** 给了才出「移除本地项目」；实际确认弹窗由调用方接管 */
	onRemove?: () => void;
}) {
	const t = useT();
	const titleId = useId();
	const ref = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const [draft, setDraft] = useState(label);
	const folder = pathLastSegment(cwd) ?? cwd;

	// 打开即聚焦输入框：改名是这里唯一的主操作
	useEffect(() => {
		inputRef.current?.focus();
		inputRef.current?.select();
	}, []);

	useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			if (ref.current?.contains(event.target as Node)) return;
			onCancel();
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") onCancel();
		};
		window.addEventListener("pointerdown", onPointerDown, true);
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("pointerdown", onPointerDown, true);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, [onCancel]);

	return createPortal(
		<div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/6" role="presentation">
			<div
				ref={ref}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				className="relative w-[392px] rounded-2xl bg-surface px-[22px] pt-5 pb-4 shadow-dialog"
			>
				<h2 id={titleId} className="pr-6 text-ui-19 font-bold tracking-[-0.01em] text-ink">
					{t("sidebar.editProject")}
				</h2>
				<div className="mt-3 flex h-10 items-center gap-2 rounded-[10px] bg-hover px-3">
					<FolderIcon size={14} className="shrink-0 text-ink-faint" />
					<input
						ref={inputRef}
						value={draft}
						aria-label={t("sidebar.projectName")}
						placeholder={t("sidebar.projectName")}
						className="min-w-0 flex-1 bg-transparent text-ui-13 text-ink outline-none placeholder:text-ink-faint"
						onChange={(event) => setDraft(event.target.value)}
						onKeyDown={(event) => {
							if (event.key !== "Enter") return;
							event.preventDefault();
							onSave(draft);
						}}
					/>
				</div>
				<p className="mt-4 text-ui-12 text-ink-dim">{t("sidebar.sourceFolders")}</p>
				<ul className="mt-1.5 overflow-hidden rounded-[10px] bg-hover">
					<li className="flex h-10 items-center gap-2 px-3 text-ui-13 text-ink-2">
						<FolderIcon size={14} className="shrink-0 text-ink-faint" />
						<span className="min-w-0 flex-1 truncate">{folder}</span>
					</li>
				</ul>
				<div className="mt-4 flex items-center gap-2">
					{onRemove && (
						<button
							type="button"
							className="flex h-8 items-center rounded-[9px] bg-err/10 px-3 text-ui-13 text-err transition-colors hover:bg-err/15"
							onClick={onRemove}
						>
							{t("sidebar.removeLocalProject")}
						</button>
					)}
					<div className="ml-auto flex gap-2">
						<button
							type="button"
							className="flex h-8 items-center rounded-[9px] px-3.5 text-ui-13 text-ink-dim transition-colors hover:bg-hover hover:text-ink"
							onClick={onCancel}
						>
							{t("common.cancel")}
						</button>
						<button
							type="button"
							className="flex h-8 items-center rounded-[9px] bg-ink px-3.5 text-ui-13 font-medium text-on-ink transition-colors hover:bg-ink-2"
							onClick={() => onSave(draft)}
						>
							{t("common.save")}
						</button>
					</div>
				</div>
				<button
					type="button"
					className="absolute top-4 right-4 flex text-ink-faint transition-colors hover:text-ink-2"
					onClick={onCancel}
					aria-label={t("common.cancel")}
				>
					<CloseIcon size={14} />
				</button>
			</div>
		</div>,
		document.body,
	);
}
