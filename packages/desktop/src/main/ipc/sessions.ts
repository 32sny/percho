import type { PiBackend } from "@percho/backend";
import { SESSION_CHANNELS } from "@percho/shared";
import { taskNotificationObserver } from "../task-notifications";
import { registerInvokeHandlers } from "./invoke";

/** 会话域：Session* 通道（生命周期/提示/导出/fork/撤回）+ 模型列表 + 项目文件/信任 */
export function registerSessionsIpc(backend: PiBackend): void {
	// 已表化通道（shared/ipc-channels.ts SESSION_CHANNELS）：handler 与通道定义同源校验
	registerInvokeHandlers(SESSION_CHANNELS, {
		createSession: ({ options }) => backend.createSession(options),
		listSessions: ({ cwd }) => backend.listSessions(cwd),
		listAllSessions: () => backend.listAllSessions(),
		openSession: ({ filePath }) => backend.openSession(filePath),
		closeSession: async ({ sessionId, intent, stopBackgroundSubagents }) => {
			const result = await backend.closeSession(sessionId, intent, { stopBackgroundSubagents });
			// 真的关掉了才清观测态：被拒绝（策略判定后它又开始跑）时保留，否则这轮结束就漏报
			if (result.closed) taskNotificationObserver.unload(sessionId);
			return result;
		},
		getChannelSubscriptionSessionIds: () => backend.getChannelSubscriptionSessionIds(),
		deleteSession: async ({ sessionId, sessionFile }) => {
			const result = await backend.deleteSession(sessionId, sessionFile);
			taskNotificationObserver.delete(sessionId);
			return result;
		},
		archiveSession: async ({ sessionId, archived }) => {
			await backend.setSessionArchived(sessionId, archived);
		},
		moveSession: ({ sessionId, sessionFile, targetCwd }) =>
			backend.moveSession(sessionId, targetCwd, sessionFile),
		exportSessionTranscript: ({ sessionId, sessionFile, cwd, name }) =>
			backend.exportSessionTranscript(sessionId, sessionFile, cwd, name),
		prompt: ({ sessionId, text, images, document }) => backend.prompt(sessionId, text, images, document),
		submitMessage: (request) => backend.submitMessage(request),
		getMessageControl: ({ sessionId }) => backend.getMessageControl(sessionId),
		changePendingMessage: (request) => backend.changePendingMessage(request),
		recoverPendingMessage: (request) => backend.recoverPendingMessage(request),
		stopMessageControl: (request) => backend.stopMessageControl(request),
		retryLastFailedTurn: ({ sessionId, ref }) => backend.retryLastFailedTurn(sessionId, ref),
		abort: ({ sessionId }) => backend.abort(sessionId),
		setModel: ({ sessionId, provider, modelId }) => backend.setModel(sessionId, provider, modelId),
		setThinkingLevel: ({ sessionId, level }) => backend.setThinkingLevel(sessionId, level),
		getSessionMessages: ({ sessionId }) => backend.getSessionMessages(sessionId),
		getSessionHistoryWindow: ({ sessionId }) => backend.getSessionHistoryWindow(sessionId),
		getSessionHistoryPage: ({ sessionId, cursor }) => backend.getSessionHistoryPage(sessionId, cursor),
		getSessionHistoryImage: (ref) => backend.getSessionHistoryImage(ref),
		getSessionNavigation: ({ sessionId, generation }) => backend.getSessionNavigation(sessionId, generation),
		getSessionHoverPreview: ({ sessionId, cwd, liveRuns, childrenOffset }) => {
			if (childrenOffset !== undefined) {
				return backend.getSessionHoverPreview(sessionId, cwd, liveRuns, childrenOffset);
			}
			if (liveRuns !== undefined) return backend.getSessionHoverPreview(sessionId, cwd, liveRuns);
			return backend.getSessionHoverPreview(sessionId, cwd);
		},
		markSessionHistoryReady: ({ sessionId }) => backend.markSessionHistoryReady(sessionId),
		setViewedSubagent: ({ sessionId }) => backend.setViewedSubagent(sessionId),
		getTodos: ({ sessionId }) => backend.getTodos(sessionId),
		compact: ({ sessionId, customInstructions }) => backend.compact(sessionId, customInstructions),
		getStats: ({ sessionId }) => backend.getStats(sessionId),
		getContextUsage: ({ sessionId }) => backend.getContextUsage(sessionId),
		getQuota: () => backend.getQuota(),
		clearQueue: ({ sessionId }) => backend.clearQueue(sessionId),
		getFollowUpMessages: ({ sessionId }) => backend.getFollowUpMessages(sessionId),
		listSlashCommands: ({ sessionId }) => backend.listSlashCommands(sessionId),
		listSlashCommandsForCwd: ({ cwd }) => backend.listSlashCommandsForCwd(cwd),
		setSessionName: ({ sessionId, name, cwd }) => backend.setSessionName(sessionId, name, cwd),
		exportSession: ({ sessionId, format }) => backend.exportSession(sessionId, format),
		forkSession: ({ sessionId, ref }) => backend.forkSession(sessionId, ref),
		recallMessage: ({ sessionId, ref }) => backend.recallMessage(sessionId, ref),
		getLoadedResources: ({ sessionId }) => backend.getLoadedResources(sessionId),
		getChannelSubscriptions: ({ sessionId }) => backend.getChannelSubscriptions(sessionId),
		listModels: () => backend.listModels(),
		listProjectFiles: ({ cwd }) => backend.listProjectFiles(cwd),
		ensureProjectTrust: ({ cwd }) => backend.ensureProjectTrust(cwd),
	});
}
