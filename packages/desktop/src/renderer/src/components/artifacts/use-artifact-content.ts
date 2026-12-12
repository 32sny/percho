import { useEffect, useState } from "react";
import { getPi } from "../../api";
import { selectActiveCwd } from "../../lib/active-cwd";
import { useSessionsStore } from "../../stores/sessions";

export interface WorkspaceFileContent {
	path: string;
	/** 二进制文件为空串（由 binary 标记说明原因） */
	content: string;
	truncated: boolean;
	binary: boolean;
	bytes: number;
}

/**
 * 读取当前工作区文件内容（磁盘优先）：
 * 产物面板过去只从已加载的 transcript 窗口重建内容，窗口外的文件会重建出空串而显示空白，
 * 所以真实内容以磁盘为准；读不到（已删除 / 越界 / 目录）返回 null，由调用方回落 transcript。
 */
export function useWorkspaceFileContent(path: string | null): {
	file: WorkspaceFileContent | null;
	loading: boolean;
} {
	const cwd = useSessionsStore(selectActiveCwd);
	const [file, setFile] = useState<WorkspaceFileContent | null>(null);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		if (!path || !cwd) {
			setFile(null);
			setLoading(false);
			return;
		}
		let cancelled = false;
		setLoading(true);
		void getPi()
			.readWorkspaceFile({ cwd, path })
			.then((result) => {
				if (cancelled) return;
				if (!result.ok) {
					setFile(null);
					return;
				}
				setFile({
					path,
					content: result.binary ? "" : result.content,
					truncated: result.truncated,
					binary: result.binary,
					bytes: result.bytes,
				});
			})
			.catch(() => {
				if (!cancelled) setFile(null);
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [path, cwd]);

	return { file, loading };
}
