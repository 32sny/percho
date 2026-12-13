import { useMemo, useState } from "react";
import { useSessionsStore } from "../../stores/sessions";
import { useTranscriptStore } from "../../stores/transcript";
import { useUiStore } from "../../stores/ui";
import { type ArtifactItem, artifactsFromTranscript } from "./artifacts-from-transcript";
import { useWorkspaceFileContent } from "./use-artifact-content";

export type { ArtifactItem };

/** 内容来源与状态：磁盘优先，transcript 重建只作回落（窗口外的文件重建出来是空的） */
export interface ArtifactContentInfo {
	source: "disk" | "session";
	loading: boolean;
	/** 磁盘文件超过读取上限，只展示了前 2MB */
	truncated: boolean;
	/** 二进制文件：内容为空串，不假装是空文件 */
	binary: boolean;
	bytes: number | null;
}

/**
 * 产物面板数据源，三件事各归其位：
 * 1. 清单与元信息 ← `artifactsFromTranscript`（纯函数，可单测）
 * 2. 选中哪一项 ← 本 hook（用户选择 / diffFocus / 首个可预览项）
 * 3. 真实内容 ← `useWorkspaceFileContent`（磁盘优先，读不到才回落 transcript 重建）
 */
export function useArtifacts() {
	const activeSessionId = useSessionsStore((s) => s.activeSessionId);
	const transcript = useTranscriptStore((s) => (activeSessionId ? s.bySession[activeSessionId] : null));
	const diffFocus = useUiStore((s) => s.diffFocus);
	const [activeArtifactId, setActiveArtifactId] = useState<string | null>(null);

	const artifacts = useMemo<ArtifactItem[]>(
		() => artifactsFromTranscript(transcript?.messages, transcript?.streaming?.tools),
		[transcript],
	);

	const activeArtifact = useMemo(() => {
		if (artifacts.length === 0) return null;
		if (activeArtifactId) {
			const found = artifacts.find((a) => a.id === activeArtifactId);
			if (found) return found;
		}
		// diffFocus 触发时优先匹配对应文件（chip → 产物联动）
		if (diffFocus?.sectionKey) {
			const focusMatched = artifacts.find(
				(a) => a.toolKey === diffFocus.sectionKey || a.path.includes(diffFocus.sectionKey),
			);
			if (focusMatched) return focusMatched;
		}
		// 默认首选第一个可预览项，否则取第一个
		return artifacts.find((a) => a.previewable) ?? artifacts[0]!; // 上面的空数组判断保证存在
	}, [artifacts, activeArtifactId, diffFocus]);

	const activePath = activeArtifact?.path ?? null;
	const { file: disk, loading: loadingDisk } = useWorkspaceFileContent(activePath);
	const fromDisk = activeArtifact !== null && disk !== null && disk.path === activeArtifact.path;

	const resolvedActive = useMemo(() => {
		if (!activeArtifact || !fromDisk || !disk) return activeArtifact;
		// 二进制：内容置空并关掉预览，由界面明说原因而不是显示空白
		if (disk.binary) return { ...activeArtifact, content: "", previewable: false };
		return { ...activeArtifact, content: disk.content };
	}, [activeArtifact, disk, fromDisk]);

	const contentInfo: ArtifactContentInfo = {
		source: fromDisk ? "disk" : "session",
		loading: loadingDisk,
		truncated: fromDisk && disk ? disk.truncated : false,
		binary: fromDisk && disk ? disk.binary : false,
		bytes: fromDisk && disk ? disk.bytes : null,
	};

	return {
		artifacts,
		activeArtifact: resolvedActive,
		contentInfo,
		setActiveArtifactId,
	};
}
