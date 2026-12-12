import type { MessageKey } from "../../i18n";
import type { RightPanelTab } from "../../stores/ui";
import { ArtifactsDrawer } from "../artifacts/ArtifactsDrawer";
import { DiffSidebar } from "../diff/DiffSidebar";
import { GitLens } from "../git-lens/GitLens";

export interface RightPanelTabDef {
	key: RightPanelTab;
	/** tab 文案 key（顺序与展示名的唯一真源，外壳直接消费） */
	labelKey: MessageKey;
	Component: () => React.ReactElement;
}

/**
 * 右侧栏 tab 的唯一真源：顺序 = 界面顺序。
 * 加/删/换 tab 只改这里——外壳（PanelShell）用 labelKey，入口（RightPanel）用 Component，
 * 两边不再各维护一份、靠人肉对齐顺序。
 */
export const RIGHT_PANEL_TABS: readonly RightPanelTabDef[] = [
	{ key: "changes", labelKey: "diff.title", Component: DiffSidebar },
	{ key: "git", labelKey: "panel.git", Component: GitLens },
	{ key: "artifacts", labelKey: "panel.artifacts", Component: ArtifactsDrawer },
];
