import { useCallback, useState } from "react";
import { useUiStore } from "../../stores/ui";
import { TopBar } from "./TopBar";
import { useArtifacts } from "./useArtifacts";
import { Viewport } from "./Viewport";
import { ZoomBar } from "./ZoomBar";
import "./ArtifactsDrawer.css";

/** 截断提示里的原始大小：未知就不编数字 */
function formatFileSize(bytes: number | null): string {
	if (bytes === null) return "大小未知";
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 产物面板（右侧栏 artifacts tab 的内容，外壳与关闭由 PanelShell 负责）。
 * 展开态放大到视口宽度是跨组件状态（外壳要据此改宽度并禁用拖拽），放在 ui store。
 */
export function ArtifactsDrawer() {
	const { artifacts, activeArtifact, contentInfo, setActiveArtifactId } = useArtifacts();
	const [viewMode, setViewMode] = useState<"preview" | "code">("preview");
	const [zoom, setZoom] = useState(100);
	const isExpanded = useUiStore((s) => s.artifactsExpanded);
	const toggleExpand = useUiStore((s) => s.toggleArtifactsExpanded);

	const onToggleViewMode = useCallback((mode: "preview" | "code") => setViewMode(mode), []);

	return (
		<>
			<TopBar
				artifacts={artifacts}
				activeArtifact={activeArtifact}
				viewMode={viewMode}
				onSelectArtifact={setActiveArtifactId}
				onToggleViewMode={onToggleViewMode}
				onToggleExpand={toggleExpand}
				isExpanded={isExpanded}
			/>

			{contentInfo.truncated && (
				<div className="art-content-note">
					文件较大，仅显示前 2 MB（原文件 {formatFileSize(contentInfo.bytes)}）
				</div>
			)}

			<Viewport artifact={activeArtifact} viewMode={viewMode} zoom={zoom} loading={contentInfo.loading} />

			{activeArtifact?.previewable && viewMode === "preview" && (
				<ZoomBar zoom={zoom} onZoomChange={setZoom} onReset={() => setZoom(100)} />
			)}
		</>
	);
}
