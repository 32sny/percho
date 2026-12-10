import { useT } from "../../i18n";
import { useChannelViewStore } from "../../stores/channel-view";
import { ChannelIcon } from "../icons";

/**
 * 侧栏「协作频道」分组（对齐上游形态：频道直接列在会话旁边，点击切到主区域）。
 *
 * **跨项目**：频道按项目隔离，这里把已知项目的频道按项目分组列出——
 * 否则切到没有频道的项目就会误以为「没有频道」（这是上游用全局数据库天然避免的问题）。
 *
 * 空列表整段不渲染，避免给没用过频道的项目添噪音。
 */
/** 频道最后活动时间的短格式：`2026-12-10 15:44:54` → `12月10日`；旧格式只有时刻则原样取前 5 字 */
function shortDate(at: string | null): string {
	if (!at) return "";
	const full = /(\d{4})-(\d{2})-(\d{2})/.exec(at);
	if (full) return `${Number(full[2] ?? 0)}月${Number(full[3] ?? 0)}日`;
	return at.slice(0, 5);
}

export function ChannelSection() {
	const t = useT();
	const groups = useChannelViewStore((s) => s.groups);
	const active = useChannelViewStore((s) => s.active);
	const view = useChannelViewStore((s) => s.view);
	const openTopic = useChannelViewStore((s) => s.openTopic);
	const setView = useChannelViewStore((s) => s.setView);

	const total = groups.reduce((sum, group) => sum + group.channels.length, 0);
	if (total === 0) return null;
	const expanded = view === "channels";

	return (
		<section className="mt-1">
			<button
				type="button"
				className="flex h-8 w-full items-center gap-1.5 rounded-[7px] px-1.5 text-ui-12 font-medium text-ink-dim transition-colors hover:bg-hover hover:text-ink"
				onClick={() => setView(expanded ? "chat" : "channels")}
				aria-expanded={expanded}
			>
				<span className="truncate">{t("channels.title")}</span>
				<span className="text-ink-faint">{total}</span>
			</button>
			{expanded &&
				groups.map((group) => (
					<div key={group.cwd} className="mb-1">
						<div className="truncate px-2 py-0.5 text-ui-12 text-ink-faint" title={group.cwd}>
							{group.projectName}
						</div>
						<ul className="flex flex-col gap-0.5">
							{group.channels.map((channel) => {
								const isActive = active?.cwd === group.cwd && active.topic === channel.topic;
								return (
									<li key={`${group.cwd}:${channel.topic}`}>
										<button
											type="button"
											className={`flex h-[31px] w-full items-center gap-2 rounded-[7px] px-1.5 text-left text-ui-135 transition-colors hover:bg-hover ${
												isActive ? "font-medium text-ink" : "text-ink-dim"
											}`}
											onClick={() => void openTopic(group.cwd, channel.topic)}
										>
											<span
												className="grid h-4 w-4 shrink-0 place-items-center text-ink-faint"
												aria-hidden="true"
											>
												<ChannelIcon size={12} />
											</span>
											<span className="min-w-0 flex-1 truncate">{channel.topic}</span>
											<span className="shrink-0 text-ui-11 text-ink-faint">
												{channel.closed ? t("channels.closed") : shortDate(channel.lastAt)}
											</span>
										</button>
									</li>
								);
							})}
						</ul>
					</div>
				))}
		</section>
	);
}
