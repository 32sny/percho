import type { PiBackend } from "@percho/backend";
import { MCP_CHANNELS, SETTINGS_CHANNELS } from "@percho/shared";
import { registerInvokeHandlers } from "./invoke";

/** 设置域：provider 设置 + 权限门控配置 + 项目信任应答 */
export function registerSettingsIpc(backend: PiBackend): void {
	// MCP 域（spec §5）：官方内置 mcp 扩展的 mcp.json 读写与运行态操作
	registerInvokeHandlers(MCP_CHANNELS, {
		mcpConfigList: (input) => backend.getMcpConfig(input),
		mcpConfigUpsert: (input) => backend.upsertMcpServer(input),
		mcpConfigImport: (input) => backend.importMcpServers(input),
		mcpConfigRemove: (input) => backend.removeMcpServer(input),
		mcpReconnect: (input) => backend.reconnectMcpServer(input),
		mcpLogin: (input) => backend.mcpLogin(input),
	});

	registerInvokeHandlers(SETTINGS_CHANNELS, {
		getModelDiagnostics: () => backend.settings.getModelDiagnostics(),
		listProviders: ({ options }) => backend.settings.listProviders(options),
		saveApiKey: ({ providerId, key }) => backend.settings.saveApiKey(providerId, key),
		removeCredential: ({ providerId }) => backend.settings.removeCredential(providerId),
		addCustomProvider: ({ input }) => backend.settings.addCustomProvider(input),
		updateCustomProvider: ({ input }) => backend.settings.updateCustomProvider(input),
		removeCustomProvider: ({ providerId }) => backend.settings.removeCustomProvider(providerId),
		setProviderBaseUrl: ({ providerId, baseUrl, apiKey }) =>
			backend.settings.setProviderBaseUrl(providerId, baseUrl, apiKey),
		testProvider: ({ providerId, modelId }) => backend.settings.testProvider(providerId, modelId),
		discoverProviderModels: (input) => backend.settings.discoverProviderModels(input),
		cancelProviderModelDiscovery: ({ requestId }) => backend.settings.cancelModelDiscovery(requestId),
		getModelPrefs: () => backend.modelPrefs.getPrefs(),
		setModelHidden: ({ provider, modelId, hidden }) =>
			backend.modelPrefs.setModelHidden(provider, modelId, hidden),
		setModelsHidden: ({ provider, modelIds, hidden }) =>
			backend.modelPrefs.setModelsHidden(provider, modelIds, hidden),
		setProviderModelsHidden: ({ provider, hidden }) =>
			backend.modelPrefs.setProviderModelsHidden(provider, hidden),
		setSubagentModel: ({ agent, modelRef }) => backend.modelPrefs.setSubagentModel(agent, modelRef),
		setSubagentThinking: ({ agent, level }) => backend.modelPrefs.setSubagentThinking(agent, level),
		setSubagentPreferBuiltin: ({ enabled }) => backend.modelPrefs.setSubagentPreferBuiltin(enabled),
		listSubagents: () => backend.listSubagents(),
		startProviderLogin: ({ loginId, providerId }) => backend.login.startLogin(loginId, providerId),
		cancelProviderLogin: ({ loginId }) => backend.login.cancel(loginId),
		respondProviderLogin: ({ loginId, promptId, value }) => backend.login.respond(loginId, promptId, value),
		respondPermission: ({ requestId, answer }) => backend.respondPermission(requestId, answer),
		getPermissionConfig: () => backend.getPermissionConfig(),
		getPermissionMode: ({ sessionId }) => backend.getSessionPermissionMode(sessionId),
		setPermissionMode: ({ sessionId, mode }) => backend.setSessionPermissionMode(sessionId, mode),
		getContextManagerConfig: () => backend.getContextManagerConfig(),
		setContextManagerMode: ({ mode }) => backend.setContextManagerMode(mode),
		getWebSearchStatus: () => backend.getWebSearchStatus(),
		setWebSearchKey: ({ apiKey }) => backend.setWebSearchKey(apiKey),
		getChannelWatchConfig: () => backend.getChannelWatchConfig(),
		setChannelWatchEnabled: ({ enabled }) => backend.setChannelWatchEnabled(enabled),
		// 频道只读视图（一期）：列表与单个频道的消息，不改任何频道状态
		listChannels: ({ cwd }) => backend.listChannels(cwd),
		listAllChannels: ({ cwds }) => backend.listAllChannels(cwds),
		createChannel: ({ cwd, topic }) => backend.createChannel(cwd, topic),
		renameChannel: ({ cwd, from, to }) => backend.renameChannel(cwd, from, to),
		deleteChannel: ({ cwd, topic }) => backend.deleteChannel(cwd, topic),
		postChannelMessage: ({ cwd, topic, message }) => backend.postChannelMessage(cwd, topic, message),
		getChannelMessages: ({ cwd, topic }) => backend.getChannelMessages(cwd, topic),
		getCodemodeConfig: () => backend.getCodemodeConfig(),
		setCodemodeEnabled: ({ enabled }) => backend.setCodemodeEnabled(enabled),
		setCodemodeOnly: ({ only }) => backend.setCodemodeOnly(only),
		respondTrust: ({ requestId, answer }) => backend.respondTrust(requestId, answer),
		getPendingTrustRequests: () => backend.getPendingTrustRequests(),
	});
}
