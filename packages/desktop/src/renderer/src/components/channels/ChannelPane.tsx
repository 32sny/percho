import type { ChannelMessage, ChannelProjectGroup } from "@percho/shared";
import { useState } from "react";
import { getPi } from "../../api";
import { useT } from "../../i18n";
import { type ChannelFilter, useChannelViewStore } from "../../stores/channel-view";
import { ArrowLeftIcon, ArrowUpIcon } from "../icons";
import { Tooltip } from "../ui/Tooltip";
import { ChannelAvatar } from "./ChannelAvatar";
import { ChannelBell } from "./ChannelBell";

/**
 * 频道视图（对齐上游 Jaxton07/percho 的 master-detail 结构）：
 * 左侧是频道目录（带 `频道 / 已归档 / 全部` 三档过滤），右侧是选中频道的留言与输入框。
 *
 * 与聊天的关系：App 用 `hidden` 保留聊天 DOM（不卸载，滚动位置与草稿不丢），本组件叠加其上。
 * 刷新走页面级轮询，由 App 在频道视图激活时驱动。
 */
export function ChannelPane() {
	const t = useT();
	const active = useChannelViewStore((s) => s.active);
	const messages = useChannelViewStore((s) => s.messages);
	const setView = useChannelViewStore((s) => s.setView);

	return (
		<div className="relative flex min-h-0 flex-1">
			{/* 左：频道目录 */}
			<aside className="flex w-[248px] shrink-0 flex-col overflow-hidden">
				<div className="shrink-0 px-3 pt-3 pb-1">
					<ChannelFilterTabs />
				</div>
				<div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 thin-scrollbar">
					<ChannelDirectory />
				</div>
			</aside>

			{/* 右：留言 */}
			<section className="flex min-w-0 flex-1 flex-col">
				{active ? (
					<>
						<header className="shrink-0 px-6 pt-3 pb-1">
							<button
								type="button"
								className="flex items-center gap-1.5 rounded-md text-ui-13 text-ink-2 transition-colors hover:text-ink"
								onClick={() => setView("chat")}
							>
								<ArrowLeftIcon size={14} />
								<span>{t("channels.backToChat")}</span>
							</button>
							<div className="mt-2 flex items-baseline gap-2">
								<h1 className="min-w-0 truncate text-ui-15 font-semibold text-ink">#{active.topic}</h1>
								<ChannelClosedBadge cwd={active.cwd} topic={active.topic} />
							</div>
							<p className="mt-0.5 text-ui-11 text-ink-faint">
								{t("channels.subtitle", { project: active.projectName, count: messages?.length ?? 0 })}
							</p>
						</header>
						<div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 thin-scrollbar">
							<ChannelMessages messages={messages} environment={active.cwd} />
						</div>
						<ChannelComposer cwd={active.cwd} topic={active.topic} />
					</>
				) : (
					<p className="px-6 py-6 text-ui-13 text-ink-faint">{t("channels.pickHint")}</p>
				)}
			</section>
		</div>
	);
}

/** 三档过滤：频道（进行中）/ 已归档 / 全部 */
function ChannelFilterTabs() {
	const t = useT();
	const filter = useChannelViewStore((s) => s.filter);
	const setFilter = useChannelViewStore((s) => s.setFilter);
	const options: ChannelFilter[] = ["active", "archived", "all"];
	return (
		<div className="flex items-center gap-0.5 rounded-lg bg-hover p-0.5">
			{options.map((value) => (
				<button
					key={value}
					type="button"
					className={`flex-1 rounded-md px-2 py-1 text-ui-11 transition-colors ${
						filter === value ? "bg-surface text-ink shadow-soft" : "text-ink-faint hover:text-ink-2"
					}`}
					onClick={() => setFilter(value)}
					aria-pressed={filter === value}
				>
					{t(`channels.${value}`)}
				</button>
			))}
		</div>
	);
}

/** 频道目录：按项目分组，铃铛 + 话题 + 活动时间，副标题 `项目 · N 条`（`pl-6` 对齐话题） */
function ChannelDirectory() {
	const t = useT();
	const groups = useChannelViewStore((s) => s.groups);
	const filter = useChannelViewStore((s) => s.filter);
	const active = useChannelViewStore((s) => s.active);
	const openTopic = useChannelViewStore((s) => s.openTopic);

	const visible = filterGroups(groups, filter);
	if (visible.length === 0) {
		return <p className="px-2 py-4 text-ui-11 text-ink-faint">{t(`channels.empty_${filter}`)}</p>;
	}
	return (
		<div className="flex flex-col gap-3">
			{visible.map((group) => (
				<div key={group.cwd} className="flex flex-col">
					{visible.length > 1 && (
						<div className="truncate px-2 py-0.5 text-ui-11 text-ink-faint" title={group.cwd}>
							{group.projectName}
						</div>
					)}
					{group.channels.map((channel) => {
						const isActive = active?.cwd === group.cwd && active.topic === channel.topic;
						return (
							<button
								key={`${group.cwd}:${channel.topic}`}
								type="button"
								className={`w-full rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-hover ${isActive ? "bg-hover" : ""}`}
								onClick={() => void openTopic(group.cwd, channel.topic)}
							>
								<div className="flex items-center gap-2 text-ui-13 text-ink-2">
									<ChannelBell />
									<span className="min-w-0 flex-1 truncate">{channel.topic}</span>
									{channel.lastAt && (
										<span className="shrink-0 text-ui-11 text-ink-faint">{activityTime(channel.lastAt)}</span>
									)}
								</div>
								<div className="truncate pl-6 text-ui-11 text-ink-faint">
									{t("channels.subtitle", { project: group.projectName, count: channel.messageCount })}
								</div>
							</button>
						);
					})}
				</div>
			))}
		</div>
	);
}

function ChannelClosedBadge({ cwd, topic }: { cwd: string; topic: string }) {
	const t = useT();
	const groups = useChannelViewStore((s) => s.groups);
	const closed =
		groups.find((group) => group.cwd === cwd)?.channels.find((channel) => channel.topic === topic)?.closed ??
		false;
	if (!closed) return null;
	return (
		<span className="shrink-0 rounded-md bg-hover px-1.5 py-0.5 text-ui-11 text-ink-faint">
			{t("channels.closed")}
		</span>
	);
}

/** 按三档过滤频道并丢掉空项目 */
function filterGroups(groups: ChannelProjectGroup[], filter: ChannelFilter): ChannelProjectGroup[] {
	return groups
		.map((group) => ({
			...group,
			channels: group.channels.filter((channel) =>
				filter === "all" ? true : filter === "archived" ? channel.closed : !channel.closed,
			),
		}))
		.filter((group) => group.channels.length > 0);
}

/**
 * 留言列表（对齐上游）：会话发言带头像靠左，人类发言右对齐气泡。
 * 头像由 `[environment, sender]` 确定性生成，同一发言人在换会话/重启后仍是同一张脸。
 */
function ChannelMessages({
	messages,
	environment,
}: {
	messages: ChannelMessage[] | null;
	environment: string;
}) {
	const t = useT();
	if (!messages || messages.length === 0) {
		return <p className="py-6 text-ui-13 text-ink-faint">{t("channels.noMessages")}</p>;
	}
	return (
		<div className="flex flex-col pt-2">
			{messages.map((message) =>
				message.author === "human" ? (
					<article key={message.id} className="mb-6 flex justify-end">
						<div className="max-w-[80%]">
							<div className="mb-1 flex flex-wrap justify-end gap-x-2 text-ui-11 text-ink-faint">
								<span>{t("channels.you")}</span>
								<time>{message.at}</time>
							</div>
							<p className="select-text whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-user-bubble px-4 py-2.5 text-ui-15 leading-[1.7] text-ink shadow-soft">
								{message.body}
							</p>
						</div>
					</article>
				) : (
					<article key={message.id} className="mb-6 flex items-start gap-3">
						<ChannelAvatar environment={environment} sender={message.author} />
						<div className="min-w-0 flex-1">
							<div className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
								<span className="text-ui-13 font-medium text-ink-2">{message.author}</span>
								<time className="text-ui-11 text-ink-faint">{message.at}</time>
								{message.closed && (
									<span className="rounded-md bg-hover px-1.5 py-0.5 text-ui-11 text-ink-faint">
										{t("channels.closed")}
									</span>
								)}
							</div>
							<p className="select-text whitespace-pre-wrap break-words text-ui-14 leading-relaxed text-ink-2">
								{message.body}
							</p>
						</div>
					</article>
				),
			)}
		</div>
	);
}

/** 活动时间：今天显示时刻，其他显示月/日 */
function activityTime(at: string): string {
	const date = new Date(at);
	if (Number.isNaN(date.getTime())) return at.slice(0, 5);
	return date.toDateString() === new Date().toDateString()
		? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
		: date.toLocaleDateString(undefined, { month: "numeric", day: "numeric" });
}

/**
 * 发帖输入框：写入 MESSAGES.md，作者标 `human`。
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
