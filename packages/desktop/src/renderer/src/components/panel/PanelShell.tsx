import { type ReactNode, useCallback, useEffect } from "react";
import { useT } from "../../i18n";
import type { RightPanelTab } from "../../stores/ui";
import { CloseIcon } from "../icons";
import { usePanelResize } from "./use-panel-resize";

export interface PanelShellProps {
	open: boolean;
	activeTab: RightPanelTab;
	onTabChange: (tab: RightPanelTab) => void;
	onClose: () => void;
	/** 产物面板的全屏展开态：宽度改用视口宽度并禁用拖拽 */
	expanded?: boolean;
	children: ReactNode;
}

/**
 * 右侧栏外壳（变更 / Git 透镜 / 产物共用）：一个 aside + 一层 tab 条 + 内容槽。
 * 宽度拖拽（usePanelResize）、Esc 关闭、退场动画只在这里实现一次——三个面板不再各写一套。
 * tab 条只放「切哪个面板」和关闭；每个面板自带工具栏行（汇总 / 分段控件 / 刷新），外壳不参与。
 */
export function PanelShell({
	open,
	activeTab,
	onTabChange,
	onClose,
	expanded = false,
	children,
}: PanelShellProps) {
	const t = useT();
	const { width, resizing, handleRef, handleProps } = usePanelResize();

	// 关闭：并列布局下不需要再扶持外层横向偏移（旧浮层的 translate3d 才需要）
	const handleClose = useCallback(() => {
		onClose();
	}, [onClose]);

	// Esc 关闭：外壳唯一一处监听
	useEffect(() => {
		if (!open) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") handleClose();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [open, handleClose]);

	const tabs: Array<{ key: RightPanelTab; label: string }> = [
		{ key: "changes", label: t("diff.title") },
		{ key: "git", label: t("panel.git") },
		{ key: "artifacts", label: t("panel.artifacts") },
	];

	return (
		<aside
			className={`rp-panel ${open ? "rp-open" : ""} ${resizing ? "is-resizing" : ""} ${
				expanded ? "is-expanded" : ""
			}`}
			style={expanded ? undefined : ({ "--rp-width": `${width}px` } as React.CSSProperties)}
			aria-label={t("panel.label")}
			aria-hidden={!open}
			inert={!open}
		>
			{!expanded && <div className="rp-resize-handle" ref={handleRef} {...handleProps} />}
			<div className="rp-in">
				<div className="rp-tabs" role="tablist">
					{tabs.map((tab) => (
						<button
							key={tab.key}
							type="button"
							role="tab"
							aria-selected={activeTab === tab.key}
							className={`rp-tab ${activeTab === tab.key ? "on" : ""}`}
							onClick={() => onTabChange(tab.key)}
						>
							{tab.label}
						</button>
					))}
					<button
						type="button"
						className="rp-icon-btn"
						onClick={handleClose}
						title={`${t("common.close")} (Esc)`}
						aria-label={t("common.close")}
					>
						<CloseIcon />
					</button>
				</div>
				<div className="rp-body">{children}</div>
			</div>
		</aside>
	);
}
