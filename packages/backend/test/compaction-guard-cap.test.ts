import { describe, expect, it } from "vitest";
import { hardCapTokens } from "../src/tools/compaction-guard/guard";

/**
 * 摘要输入上限：`min(ratio × window, window − 摘要输出预留 − 2048)`。
 * 这两条约束分别对应「按窗口比例封顶」与「给摘要输出和后续一轮留出空间」。
 */
describe("hardCapTokens", () => {
	it("窗口无效时返回 0（不产出负上限）", () => {
		expect(hardCapTokens({ contextWindow: 0, reserveTokens: 1000, hardCapRatio: 0.5 })).toBe(0);
		expect(hardCapTokens({ contextWindow: -1, reserveTokens: 1000, hardCapRatio: 0.5 })).toBe(0);
	});

	it("宽窗口下按比例封顶（比例线先命中）", () => {
		// 0.5 × 200k = 100k < 200k − 16k − 2048 = 181952
		expect(hardCapTokens({ contextWindow: 200_000, reserveTokens: 20_000, hardCapRatio: 0.5 })).toBe(100_000);
	});

	it("窄窗口下由「留出摘要输出」那条约束封顶", () => {
		// 0.5 × 10k = 5000 > 10k − 4000 − 2048 = 3952
		expect(hardCapTokens({ contextWindow: 10_000, reserveTokens: 5000, hardCapRatio: 0.5 })).toBe(3952);
	});

	it("模型自带 maxTokens 时收窄摘要输出预留", () => {
		// summaryMaxOut = min(0.8 × 5000 = 4000, 1000) = 1000 → 10000 − 1000 − 2048 = 6952
		expect(
			hardCapTokens({ contextWindow: 10_000, reserveTokens: 5000, maxTokens: 1000, hardCapRatio: 0.5 }),
		).toBe(5000);
	});

	it("maxTokens 为 0 或缺失时视为无单独上限", () => {
		const withZero = hardCapTokens({
			contextWindow: 10_000,
			reserveTokens: 5000,
			maxTokens: 0,
			hardCapRatio: 0.5,
		});
		const without = hardCapTokens({ contextWindow: 10_000, reserveTokens: 5000, hardCapRatio: 0.5 });
		expect(withZero).toBe(without);
	});
});
