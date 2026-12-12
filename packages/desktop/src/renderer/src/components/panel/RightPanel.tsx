import { useUiStore } from "../../stores/ui";
import { ArtifactsDrawer } from "../artifacts/ArtifactsDrawer";
import { DiffSidebar } from "../diff/DiffSidebar";
import { GitLens } from "../git-lens/GitLens";
import { PanelShell } from "./PanelShell";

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

	return (
		<PanelShell
			open={open}
			activeTab={tab}
			onTabChange={setTab}
			onClose={close}
			expanded={tab === "artifacts" && artifactsExpanded}
		>
			{open ? tab === "changes" ? <DiffSidebar /> : tab === "git" ? <GitLens /> : <ArtifactsDrawer /> : null}
		</PanelShell>
	);
}
