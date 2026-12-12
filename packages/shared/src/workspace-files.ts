/** 读取工作区内文件的只读契约：给产物预览用，避免只靠 transcript 重建内容。 */
export interface ReadWorkspaceFileOptions {
	/** 工作区根目录（会话 cwd） */
	cwd: string;
	/** 相对 cwd 或绝对路径；越界路径由主进程拒绝 */
	path: string;
}

export type ReadWorkspaceFileResult =
	| {
			ok: true;
			/** 二进制文件内容为空串（由 binary 标记说明原因，不假装是空文件） */
			content: string;
			/** 磁盘上的完整字节数 */
			bytes: number;
			/** 超过读取上限被截断（界面必须显式提示） */
			truncated: boolean;
			binary: boolean;
	  }
	| { ok: false; error: string };
