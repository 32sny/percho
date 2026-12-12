import { useUiStore } from "../../stores/ui";
import { PanelShell } from "./PanelShell";
import { RIGHT_PANEL_TABS } from "./right-panel-tabs";

/**
 * 右侧栏统一入口：一个外壳 + 三个 tab，与主区域并列（不是浮层）。
 * 只渲染当前 tab（互斥挂载）；收起直接卸载——宽度瞬变，没有退场动画要等，
 * 收起态也不会留下面板在后台继续拉 git 数据。
 */
export function RightPanel() {
	const open = useUiStore((s) => s.rightPanelOpen);
	const tab = useUiStore((s) => s.rightPanelTab);
	const setTab = useUiStore((s) => s.setRightPanelTab);
	const close = useUiStore((s) => s.closeRightPanel);
	const artifactsExpanded = useUiStore((s) => s.artifactsExpanded);
	// tab → 组件由唯一真源决定，这里不再维护第二份映射
	const ActivePanel = RIGHT_PANEL_TABS.find((def) => def.key === tab)?.Component;

	return (
		<PanelShell
			open={open}
			activeTab={tab}
			onTabChange={setTab}
			onClose={close}
			expanded={tab === "artifacts" && artifactsExpanded}
		>
			{open && ActivePanel ? <ActivePanel /> : null}
		</PanelShell>
	);
}
