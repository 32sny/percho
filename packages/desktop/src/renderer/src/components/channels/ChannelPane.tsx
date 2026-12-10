import type { ChannelMessage } from "@percho/shared";
import { useState } from "react";
import { getPi } from "../../api";
import { useT } from "../../i18n";
import { useChannelViewStore } from "../../stores/channel-view";
import { ArrowUpIcon, ChannelIcon } from "../icons";
import { Tooltip } from "../ui/Tooltip";

/**
 * 频道主区域（对齐上游形态）：占据聊天区位置，跨项目频道列表 ↔ 单个频道的消息流。
 *
 * 与聊天的关系：App 用 `hidden` 保留聊天 DOM（不卸载，滚动位置与草稿不丢），
 * 本组件叠加在它上面。刷新走页面级轮询，由 App 在频道视图激活时驱动。
 *
 * 视觉沿用项目规范（docs/ui.md）：不画结构分隔线，靠留白分层；消息是纯文本块，
 * 不加卡片底/边框（与聊天消息流一致）；输入框复用 Composer 配方。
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
	const closed = active
		? (groups.find((group) => group.cwd === active.cwd)?.channels.find((c) => c.topic === active.topic)
				?.closed ?? false)
		: false;

	return (
		<div className="relative flex min-h-0 flex-1 flex-col">
			<header className="shrink-0 px-6 pt-3 pb-2">
				{active && (
					<button
						type="button"
						className="mb-1.5 rounded-md text-ui-12 text-ink-faint transition-colors hover:text-ink-2"
						onClick={backToList}
					>
						{t("channels.back")}
					</button>
				)}
				<div className="flex items-center gap-2">
					<h1 className="text-ui-15 font-semibold text-ink">{t("channels.title")}</h1>
				</div>
				{active && (
					<div className="mt-1 flex items-baseline gap-2">
						<h2 className="min-w-0 truncate text-ui-13 text-ink-2">#{active.topic}</h2>
						{closed && (
							<span className="shrink-0 rounded-md bg-hover px-1.5 py-0.5 text-ui-11 text-ink-faint">
								{t("channels.closed")}
							</span>
						)}
						<span className="shrink-0 text-ui-11 text-ink-faint">{active.projectName}</span>
					</div>
				)}
				{active && (
					<p className="mt-0.5 text-ui-11 text-ink-faint">
						{t("channels.total", { count: messages?.length ?? 0 })}
					</p>
				)}
			</header>

			<div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 thin-scrollbar">
				{error && <p className="py-2 text-ui-12 text-err">{t("channels.loadFailed")}</p>}
				{!active && total === 0 && <p className="py-6 text-ui-13 text-ink-faint">{t("channels.empty")}</p>}
				{!active && total > 0 && <ChannelGroups onOpen={openTopic} />}
				{active && <ChannelMessages messages={messages} />}
			</div>
			{active && <ChannelComposer cwd={active.cwd} topic={active.topic} />}
		</div>
	);
}

/** 频道最后活动时间的短格式：`2026-12-10 15:44:54` → `12-10`；旧格式只有时刻则原样 */
function shortDate(at: string | null): string {
	if (!at) return "";
	const full = /(\d{4})-(\d{2})-(\d{2})/.exec(at);
	if (full) return `${full[2]}-${full[3]}`;
	return at.slice(0, 5);
}

function ChannelGroups({ onOpen }: { onOpen: (cwd: string, topic: string) => void }) {
	const t = useT();
	const groups = useChannelViewStore((s) => s.groups);
	return (
		<div className="flex flex-col gap-5 pt-1">
			{groups.map((group) => (
				<section key={group.cwd} className="flex flex-col gap-1">
					<div className="truncate px-1 text-ui-12 text-ink-faint" title={group.cwd}>
						{group.projectName}
					</div>
					<ul className="flex flex-col">
						{group.channels.map((channel) => (
							<li key={`${group.cwd}:${channel.topic}`}>
								<button
									type="button"
									className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-hover"
									onClick={() => void onOpen(group.cwd, channel.topic)}
								>
									<span
										className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center text-ink-faint"
										aria-hidden="true"
									>
										<ChannelIcon size={13} />
									</span>
									<span className="flex min-w-0 flex-1 flex-col gap-0.5">
										<span className="flex items-baseline justify-between gap-3">
											<span className="truncate text-ui-13 text-ink">{channel.topic}</span>
											<span className="shrink-0 text-ui-11 text-ink-faint">{shortDate(channel.lastAt)}</span>
										</span>
										<span className="truncate text-ui-11 text-ink-faint">
											{channel.closed
												? t("channels.closed")
												: t("channels.subtitle", { project: group.projectName, count: channel.messageCount })}
										</span>
									</span>
								</button>
							</li>
						))}
					</ul>
				</section>
			))}
		</div>
	);
}

function ChannelMessages({ messages }: { messages: ChannelMessage[] | null }) {
	const t = useT();
	if (!messages || messages.length === 0) {
		return <p className="py-6 text-ui-13 text-ink-faint">{t("channels.noMessages")}</p>;
	}
	return (
		<div className="flex flex-col gap-6 pt-2">
			{messages.map((message) => {
				// 人类发言靠右并带气泡底：与聊天里「自己说的话」一致，一眼区分「我说的」和「会话说的」
				const isHuman = message.author === "human";
				return (
					<article
						key={message.id}
						className={`flex flex-col gap-1.5 ${isHuman ? "items-end" : "items-stretch"}`}
					>
						<div className="flex items-baseline gap-2">
							<span
								className={
									isHuman ? "text-ui-13 font-medium text-accent" : "text-ui-13 font-medium text-ink-2"
								}
							>
								{message.author}
							</span>
							<span className="text-ui-11 text-ink-faint">{message.at}</span>
							{message.closed && (
								<span className="rounded-md bg-hover px-1.5 py-0.5 text-ui-11 text-ink-faint">
									{t("channels.closed")}
								</span>
							)}
						</div>
						<p
							className={
								isHuman
									? "max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-hover px-3.5 py-2 text-ui-14 leading-relaxed text-ink select-text"
									: "whitespace-pre-wrap break-words text-ui-14 leading-relaxed text-ink-2 select-text"
							}
						>
							{message.body}
						</p>
					</article>
				);
			})}
		</div>
	);
}

/**
 * 发帖输入框（二期）：写入 MESSAGES.md，作者标 `human`。
 *
 * 不调 markSelfWrite —— 人类不是「某个会话的 AI 自己写」，所有订阅该频道的会话都该被唤醒；
 * 自写抑制只用于 `channel_post` 工具，防「自订阅频道自 post 自我唤醒」。
 */
function ChannelComposer({ cwd, topic }: { cwd: string; topic: string }) {
	const t = useT();
	const refresh = useChannelViewStore((s) => s.refresh);
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);

	const send = async () => {
		const message = text.trim();
		if (!message || sending) return;
		setSending(true);
		try {
			await getPi().postChannelMessage({ cwd, topic, message });
			setText("");
			await refresh();
		} finally {
			setSending(false);
		}
	};

	// 与聊天输入框同一套设计语言（docs/ui.md）：圆角容器 + 无边框输入 + 32×32 圆形发送钮。
	// 不画结构分隔线（规范：非必要不画），靠容器自身的 border 与阴影分层。
	return (
		<div className="shrink-0 px-6 pb-3">
			<div className="relative mx-auto max-w-[760px]">
				<div className="rounded-[20px] border-[0.5px] border-border bg-surface shadow-soft">
					<div className="px-4 pt-3">
						<textarea
							className="max-h-[200px] w-full resize-none bg-transparent text-ui-14 leading-relaxed text-ink outline-none placeholder:text-ink-faint select-text thin-scrollbar"
							rows={1}
							placeholder={t("channels.postPlaceholder")}
							value={text}
							onChange={(event) => setText(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter" && !event.shiftKey) {
									event.preventDefault();
									void send();
								}
							}}
						/>
					</div>
					<div className="flex items-center justify-end gap-2 px-3 pb-2">
						<Tooltip label={t("channels.send")} align="end">
							<button
								type="button"
								className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink text-on-ink transition-colors hover:bg-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-faint disabled:opacity-30"
								disabled={!text.trim() || sending}
								onClick={() => void send()}
								aria-label={t("channels.send")}
							>
								<ArrowUpIcon size={20} />
							</button>
						</Tooltip>
					</div>
				</div>
			</div>
		</div>
	);
}
