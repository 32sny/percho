import MarkdownRender from "markstream-react";
// 样式与聊天同一份（Vite 会去重）：不依赖聊天模块先被加载
import "markstream-react/index.css";
import { memo, useMemo } from "react";
import { stripFrontmatter } from "./preview-markdown";
import type { ArtifactItem } from "./useArtifacts";

export interface ViewportProps {
	artifact: ArtifactItem | null;
	viewMode: "preview" | "code";
	zoom: number;
	/** 磁盘内容还在读：此时不能挂空 iframe，否则后续 srcdoc 更新不一定重绘 */
	loading?: boolean;
}

export const Viewport = memo(function Viewport({ artifact, viewMode, zoom, loading = false }: ViewportProps) {
	const isDark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");

	const srcDoc = useMemo(() => {
		if (!artifact?.content) return "";
		// markdown 不走 iframe：交给 markstream（与聊天同一渲染器），才有表格/行内代码/列表等真渲染
		if (artifact.fileType === "markdown") return "";
		if (artifact.fileType === "svg") {
			const svgBg = isDark ? "#0d1117" : "#ffffff";
			const svgFg = isDark ? "#e6edf3" : "#1f2328";
			return `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>body{margin:0;display:flex;align-items:center;justify-content:center;height:100vh;background:${svgBg};color:${svgFg};}svg{max-width:90vw;max-height:90vh;}</style></head><body>${artifact.content}</body></html>`;
		}
		return artifact.content;
	}, [artifact, isDark]);

	const codeLines = useMemo(() => {
		if (!artifact?.content) return [];
		return artifact.content.split("\n").map((line, index) => ({
			id: `line-${index + 1}`,
			lineNo: index + 1,
			text: line,
		}));
	}, [artifact?.content]);

	if (!artifact) {
		return (
			<div className="art-empty-viewport">
				<div style={{ fontSize: 32, marginBottom: 8 }}>🎨</div>
				<div style={{ fontWeight: 600, marginBottom: 4 }}>暂无可预览的产物</div>
				<div style={{ fontSize: 12, opacity: 0.6 }}>
					在与 Agent 对话时生成 HTML/SVG/Markdown 文件，这里将自动呈现其实时渲染
				</div>
			</div>
		);
	}

	const zoomScale = zoom / 100;

	return (
		<main className="art-viewport-container">
			{viewMode === "preview" ? (
				<div className="art-preview-wrapper">
					<div
						className="art-preview-canvas"
						style={{
							transform: `scale(${zoomScale})`,
							transformOrigin: "top left",
							width: `${100 / zoomScale}%`,
							height: `${100 / zoomScale}%`,
						}}
					>
						{artifact.fileType === "markdown" ? (
							artifact.content ? (
								<div className="art-md-scroll">
									<MarkdownRender
										content={stripFrontmatter(artifact.content)}
										final
										isDark={isDark}
										/* 预览里的代码块用普通 pre：monaco 塞进缩放画布既重又容易错位 */
										renderCodeBlocksAsPre
									/>
								</div>
							) : (
								<div className="art-preview-placeholder">{loading ? "载入中…" : "该文件没有可预览内容"}</div>
							)
						) : srcDoc ? (
							<iframe
								key={`${artifact.path}:${srcDoc.length}`}
								title={`Preview: ${artifact.fileName}`}
								className="art-preview-iframe"
								srcDoc={srcDoc}
								sandbox="allow-scripts allow-modals"
							/>
						) : (
							/* 空 srcdoc 先挂上 iframe 的话，后续内容到位在 Electron 里不一定重绘，
							   表现就是「点一下源码才显示」；所以没内容就先不挂，到位了再创建。 */
							<div className="art-preview-placeholder">{loading ? "载入中…" : "该文件没有可预览内容"}</div>
						)}
					</div>
				</div>
			) : (
				<div className="art-code-wrapper">
					<div className="art-code-viewer">
						{codeLines.map((item) => (
							<div key={item.id} className="art-code-line">
								<span className="art-code-lineno">{item.lineNo}</span>
								<span className="art-code-text">{item.text}</span>
							</div>
						))}
					</div>
				</div>
			)}
		</main>
	);
});
