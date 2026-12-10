/**
 * 摘要输入的硬上限（纯函数核心：零 SDK、零仓库 import，便于离线重放同构验证）。
 *
 * 历史：`agent_settled` 时代的主动触发判定、冷却阶梯、结果判定与一次性标记，
 * 已随 m7「压缩触发改为请求前检查」整体移除（触发决策搬到 `request-trigger.ts`，
 * 原因标注由 SDK 原生 `compaction_start.reason` 提供）。
 * 本模块现在只保留仍被 `extension.ts` 使用的体积上限计算。
 */

export function hardCapTokens(input: {
	contextWindow: number;
	reserveTokens: number;
	/** `<= 0` / 缺失 = 该模型没有单独的输出上限 */
	maxTokens?: number;
	hardCapRatio: number;
}): number {
	if (!(input.contextWindow > 0)) return 0;
	const maxTokens =
		input.maxTokens !== undefined && input.maxTokens > 0 ? input.maxTokens : Number.POSITIVE_INFINITY;
	const summaryMaxOut = Math.min(Math.floor(0.8 * input.reserveTokens), maxTokens);
	return Math.min(input.hardCapRatio * input.contextWindow, input.contextWindow - summaryMaxOut - 2048);
}
