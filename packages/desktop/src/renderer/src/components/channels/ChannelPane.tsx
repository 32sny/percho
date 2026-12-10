import type { ChannelMessage } from "@percho/shared";
import { useT } from "../../i18n";
import { useChannelViewStore } from "../../stores/channel-view";

/**
 * 频道主区域（对齐上游形态）：占据聊天区位置，跨项目频道列表 ↔ 单个频道的消息流。
 *
 * 与聊天的关系：App 用 `hidden` 保留聊天 DOM（不卸载，滚动位置与草稿不丢），
 * 本组件叠加在它上面。刷新走页面级轮询，由 App 在频道视图激活时驱动。
 */
export function ChannelPane() {
	const t = useT();
	const groups = useChannelViewStore((s) => s.groups);
	const messages = useChannelViewStore((s) => s.messages);
	const active = useChannelViewStore((s) => s.active);
	const error = useChannelViewStore((s) => s.error);
	const backToList = useChannelViewStore((s) => s.backToList);
	const openTopic = useChannelViewStore((s) => s.openTopic);

	const total = groups.reduce((sum, group) => sum + group.channels.length, 0);

	return (
		<div className="relative flex min-h-0 flex-1 flex-col">
			<div className="flex shrink-0 items-center gap-2 px-6 py-3">
				{active && (
					<button
						type="button"
						className="rounded-lg px-2 py-1 text-ui-12 text-ink-faint transition-colors hover:bg-hover hover:text-ink-2"
						onClick={backToList}
					>
						{t("channels.back")}
					</button>
				)}
				<h2 className="text-ui-14 leading-[calc(1.25_/_0.875)] font-semibold text-ink">
					{active ? `#${active.topic}` : t("channels.title")}
				</h2>
				{/* 频道按项目隔离：标出所属项目，否则跨项目同名频道会分不清 */}
				{active && (
					<span className="max-w-[260px] truncate text-ui-12 text-ink-faint" title={active.cwd}>
						{active.projectName}
					</span>
				)}
			</div>

			<div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 thin-scrollbar">
				{error && <p className="py-2 text-ui-12 text-danger">{t("channels.loadFailed")}</p>}
				{!active && total === 0 && <p className="py-6 text-ui-13 text-ink-faint">{t("channels.empty")}</p>}
				{!active && total > 0 && <ChannelGroups onOpen={openTopic} />}
				{active && <ChannelMessages topic={active.topic} messages={messages} />}
			</div>
		</div>
	);
}

function ChannelGroups({ onOpen }: { onOpen: (cwd: string, topic: string) => void }) {
	const t = useT();
	const groups = useChannelViewStore((s) => s.groups);
	return (
		<div className="flex flex-col gap-5">
			{groups.map((group) => (
				<section key={group.cwd} className="flex flex-col gap-1">
					<div className="truncate px-1 text-ui-12 text-ink-faint" title={group.cwd}>
						{group.projectName}
					</div>
					<ul className="flex flex-col gap-1">
						{group.channels.map((channel) => (
							<li key={`${group.cwd}:${channel.topic}`}>
								<button
									type="button"
									className="flex w-full flex-col gap-1 rounded-lg px-3 py-2 text-left transition-colors hover:bg-hover"
									onClick={() => void onOpen(group.cwd, channel.topic)}
								>
									<div className="flex items-baseline justify-between gap-3">
										<span className="truncate text-ui-13 text-ink">#{channel.topic}</span>
										<span className="shrink-0 text-ui-12 text-ink-faint">
											{channel.closed
												? t("channels.closed")
												: `${channel.messageCount} ${t("channels.messages")}`}
										</span>
									</div>
									{channel.lastPreview && (
										<span className="truncate text-ui-12 text-ink-dim">{channel.lastPreview}</span>
									)}
									{channel.lastAt && <span className="text-ui-12 text-ink-faint">{channel.lastAt}</span>}
								</button>
							</li>
						))}
					</ul>
				</section>
			))}
		</div>
	);
}

function ChannelMessages({ topic, messages }: { topic: string; messages: ChannelMessage[] | null }) {
	const t = useT();
	if (!messages || messages.length === 0) {
		return <p className="py-6 text-ui-13 text-ink-faint">{t("channels.noMessages")}</p>;
	}
	return (
		<ul className="flex flex-col gap-4">
			{messages.map((message) => (
				<li key={message.id} className="flex flex-col gap-1">
					<div className="flex items-baseline gap-2">
						<span
							className={message.author === "human" ? "text-ui-12 text-accent" : "text-ui-12 text-ink-dim"}
						>
							{message.author}
						</span>
						<span className="text-ui-12 text-ink-faint">{message.at}</span>
						{message.closed && <span className="text-ui-12 text-ink-faint">{t("channels.closed")}</span>}
					</div>
					<p className="whitespace-pre-wrap break-words text-ui-13 text-ink-2 select-text">{message.body}</p>
				</li>
			))}
			<li className="text-ui-12 text-ink-faint">#{topic}</li>
		</ul>
	);
}
