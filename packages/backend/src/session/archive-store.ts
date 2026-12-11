import { join } from "node:path";
import { JsonStore } from "../json-store";

/**
 * 已归档会话的 id 集合（`<agentDir>/archived-sessions.json`）。
 *
 * 为什么用独立小文件而不是写进会话 JSONL：
 * - 归档是**视图状态**，不该污染会话内容（SDK 侧也不需要知道）；
 * - 会话文件由 SDK 管理，往里 append 自定义条目会让 messageCount 等投影多一层解释成本。
 *
 * 边界（明确记录）：
 * - 归档状态不随会话文件迁移（换目录/换机器会丢）；
 * - 会话被删除后可能留下僵尸 id，读取时自然忽略，不主动清理（多进程互删风险大于收益）。
 */
export interface ArchiveFile {
	ids: string[];
}

export class SessionArchiveStore {
	private readonly store: JsonStore<ArchiveFile>;

	constructor(agentDir: string) {
		this.store = new JsonStore<ArchiveFile>({
			path: join(agentDir, "archived-sessions.json"),
			defaultValue: () => ({ ids: [] }),
		});
	}

	/** 已归档的会话 id 快照 */
	async ids(): Promise<Set<string>> {
		return new Set((await this.store.read()).ids);
	}

	async archive(sessionId: string): Promise<void> {
		await this.store.update((draft) => {
			if (!draft.ids.includes(sessionId)) draft.ids.push(sessionId);
		});
	}

	async unarchive(sessionId: string): Promise<void> {
		await this.store.update((draft) => {
			draft.ids = draft.ids.filter((id) => id !== sessionId);
		});
	}
}
