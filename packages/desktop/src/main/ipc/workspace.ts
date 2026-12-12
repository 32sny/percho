import { WORKSPACE_CHANNELS } from "@percho/shared";
import { readWorkspaceFile } from "../workspace-files";
import { registerInvokeHandlers } from "./invoke";

export function registerWorkspaceIpc(): void {
	registerInvokeHandlers(WORKSPACE_CHANNELS, {
		readWorkspaceFile: (options) => readWorkspaceFile(options),
	});
}
