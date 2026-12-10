import { useT } from "../../i18n";
import { useChannelViewStore } from "../../stores/channel-view";

/**
 * 侧栏「协作频道」分组（对齐上游形态：频道直接列在会话旁边，点击切到主区域）。
 *
 * 频道按项目隔离（`<cwd>/.local/agent-work/channel/`），列表跟随侧栏选中项目；
 * 换项目由 App 的 `syncProject` 驱动重拉。空列表整段不渲染，避免给没用过频道的项目添噪音。
 *
 * 与 `channel-subscriptions` 无关：那份是「当前会话订阅了哪些频道」（驱动聊天胶囊），
 * 这里只是把项目里存在的频道列出来供查看。
 */
export function ChannelSection() {
	const t = useT();
	const channels = useChannelViewStore((s) => s.channels);
	const activeTopic = useChannelViewStore((s) => s.activeTopic);
	const view = useChannelViewStore((s) => s.view);
	const openTopic = useChannelViewStore((s) => s.openTopic);
	const setView = useChannelViewStore((s) => s.setView);

	if (channels.length === 0) return null;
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
				<span className="text-ink-faint">{channels.length}</span>
			</button>
			{expanded && (
				<ul className="flex flex-col gap-0.5">
					{channels.map((channel) => {
						const active = channel.topic === activeTopic;
						return (
							<li key={channel.topic}>
								<button
									type="button"
									className={`flex h-7 w-full items-center gap-1.5 rounded-[7px] px-2 text-left text-ui-12 transition-colors hover:bg-hover ${
										active ? "font-medium text-ink" : "text-ink-dim"
									}`}
									onClick={() => void openTopic(channel.topic)}
								>
									<span className="truncate">#{channel.topic}</span>
									{channel.closed && (
										<span className="shrink-0 text-ui-12 text-ink-faint">{t("channels.closed")}</span>
									)}
								</button>
							</li>
						);
					})}
				</ul>
			)}
		</section>
	);
}
