import type { AnyChannelDef, InvokeHandlers } from "@percho/shared";
import { type IpcMainInvokeEvent, ipcMain } from "electron";

/**
 * 表驱动 invoke 注册：通道字符串来自子表（shared/ipc-channels.ts 单一事实源），
 * handler 体在域文件就近维护（satisfies/InvokeHandlers 构造点校验 args/ret 类型）。
 * event 可选：只有需要校验调用方来源的 handler（如通知就绪信号）才取它。
 */
export function registerInvokeHandlers<T extends Record<string, AnyChannelDef>>(
	table: T,
	handlers: {
		[K in keyof T]: (
			args: Parameters<InvokeHandlers<T>[K]>[0],
			event?: IpcMainInvokeEvent,
		) => ReturnType<InvokeHandlers<T>[K]>;
	},
): void {
	for (const [key, def] of Object.entries(table) as [keyof T & string, AnyChannelDef][]) {
		const handler = handlers[key] as (args: unknown, event?: IpcMainInvokeEvent) => unknown;
		ipcMain.handle(def.channel, (event, args) => handler(args, event));
	}
}
