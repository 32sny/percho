import type { CompactionPause } from "@percho/shared";
import { useT } from "../../i18n";

const reasonKeys = {
	failed: "compaction.paused.failed",
	"still-over-threshold": "compaction.paused.overThreshold",
	"nothing-to-compact": "compaction.paused.noHistory",
	"context-changed": "compaction.paused.contextChanged",
} as const;

/**
 * 压缩暂停状态行：说明为什么停下来、附错误摘要、提示怎么恢复。
 * SDK `compaction_pause` 事件驱动（reducer 写入 transcript.compactionPause）；不属于持久历史，
 * 重连后由同一后端快照恢复。排队消息在暂停期间保留，发新消息即解锁。
 *
 * 错误只展示首行且截断：完整错误体已由上方压缩失败卡片展示，这里再重复一遍会撑开常驻布局。
 * 悬停 `title` 可看全文。
 */
export function CompactionPauseNote({ pause }: { pause: CompactionPause }) {
	const t = useT();
	const errorSummary = pause.errorMessage?.split("\n")[0]?.slice(0, 120);
	return (
		<div role="status" className="flex flex-col gap-1 text-ui-12 text-ink-dim">
			<p>{t(reasonKeys[pause.reason])}</p>
			{errorSummary && (
				<p className="truncate text-ink-faint" title={pause.errorMessage}>
					{errorSummary}
				</p>
			)}
			<p className="text-ink-faint">{t("compaction.paused.resumeHint")}</p>
		</div>
	);
}
