import { create } from "zustand";

/** chip → 侧栏跳转目标（nonce 保证重复跳同文件也重触发） */
export interface DiffFocus {
	/** 目标文件卡的首个 section key（TurnFileChange.sections[0].toolCallKey） */
	sectionKey: string;
	nonce: number;
}

/** 右侧栏三个 tab（同一外壳，互斥渲染） */
export type RightPanelTab = "changes" | "git" | "artifacts";

/** 变更面板视图：工作区（git 真实改动） / 按轮（本会话 edit/write 流水） */
export type DiffView = "worktree" | "turns";
export type DiffScope = "all" | "latest";

interface UiStore {
	/** todo 面板展开态（按会话，切换会话互不影响；不含持久化） */
	todoExpanded: Record<string, boolean>;
	toggleTodoExpanded: (sessionId: string) => void;
	/** 右侧栏开关（内存态，不持久化——重启统一关闭，用户已定） */
	rightPanelOpen: boolean;
	rightPanelTab: RightPanelTab;
	/** 顶栏按钮 / 快捷键：该 tab 已打开则收起，否则切到该 tab 并打开 */
	toggleRightPanel: (tab: RightPanelTab) => void;
	/** 顶栏单一开关：不动 tab，只开关当前面板 */
	toggleRightPanelOpen: () => void;
	/** 直接打开并切到指定 tab（chip 跳转、快捷键直达用） */
	openRightPanel: (tab: RightPanelTab) => void;
	closeRightPanel: () => void;
	setRightPanelTab: (tab: RightPanelTab) => void;
	/** 变更面板的内部视图与范围放 store：切 tab / 关再开不丢用户选择 */
	diffView: DiffView;
	setDiffView: (view: DiffView) => void;
	diffScope: DiffScope;
	setDiffScope: (scope: DiffScope) => void;
	/** 产物面板展开态：外壳据此改宽度并禁用拖拽，所以只能放 store */
	artifactsExpanded: boolean;
	toggleArtifactsExpanded: () => void;
	/** chip 跳转侧栏的聚焦目标（侧栏消费后清除） */
	diffFocus: DiffFocus | null;
	setDiffFocus: (sectionKey: string) => void;
	clearDiffFocus: () => void;
}

/** 界面态里只放「不跨会话、不落盘」的瞬时开关；持久化偏好一律走 ui-preferences */
export const useUiStore = create<UiStore>((set) => ({
	todoExpanded: {},
	toggleTodoExpanded: (sessionId) =>
		set((state) => ({
			todoExpanded: { ...state.todoExpanded, [sessionId]: !state.todoExpanded[sessionId] },
		})),
	rightPanelOpen: false,
	rightPanelTab: "changes",
	toggleRightPanel: (tab) =>
		set((state) =>
			state.rightPanelOpen && state.rightPanelTab === tab
				? { rightPanelOpen: false }
				: { rightPanelOpen: true, rightPanelTab: tab },
		),
	openRightPanel: (tab) => set({ rightPanelOpen: true, rightPanelTab: tab }),
	toggleRightPanelOpen: () => set((state) => ({ rightPanelOpen: !state.rightPanelOpen })),
	closeRightPanel: () => set({ rightPanelOpen: false }),
	setRightPanelTab: (tab) => set({ rightPanelOpen: true, rightPanelTab: tab }),
	diffView: "worktree",
	setDiffView: (view) => set({ diffView: view }),
	diffScope: "all",
	setDiffScope: (scope) => set({ diffScope: scope }),
	artifactsExpanded: false,
	toggleArtifactsExpanded: () => set((state) => ({ artifactsExpanded: !state.artifactsExpanded })),
	diffFocus: null,
	setDiffFocus: (sectionKey) =>
		set((state) => ({ diffFocus: { sectionKey, nonce: (state.diffFocus?.nonce ?? 0) + 1 } })),
	clearDiffFocus: () => set({ diffFocus: null }),
}));
