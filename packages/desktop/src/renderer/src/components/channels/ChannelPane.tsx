import type { ChannelMessage } from "@percho/shared";
import { useState } from "react";
import { getPi } from "../../api";
import { useT } from "../../i18n";
import { type ChannelFilter, useChannelViewStore } from "../../stores/channel-view";
import { ArrowLeftIcon, ArrowUpIcon } from "../icons";
import { Tooltip } from "../ui/Tooltip";
import { ChannelAvatar } from "./ChannelAvatar";
import { ChannelBell } from "./ChannelBell";

/**
 * 频道主区域（对齐上游 Jaxton07/percho 的 `ChannelView` / `ChannelDirectory` / `ChannelMessageList`）。
 *
 * 结构对照上游：
 * - 头部：`← 返回会话` 可点返回；标题下是话题与项目
 * - 频道列表项：铃铛图标 + 话题 + 右侧活动时间；副标题 `项目 · <项目> · N 条`（缩进对齐铃铛）
 * - 留言：会话发言带头像（`ChannelAvatar` 确定性生成），人类发言右对齐气泡
 *
 * 刷新走页面级轮询，由 App 在频道视图激活时驱动；不订阅 watcher 事件。
 */
export function ChannelPane() {
	const t = useT();
	const groups = useChannelViewStore((s) => s.groups);
	const messages = useChannelViewStore((s) => s.messages);
	const active = useChannelViewStore((s) => s.active);
	const error = useChannelViewStore((s) => s.error);
	const backToList = useChannelViewStore((s) => s.backToList);
	const openTopic = useChannelViewStore((s) => s.openTopic);

	const closed = active
		? (groups.find((group) => group.cwd === active.cwd)?.channels.find((c) => c.topic === active.topic)
				?.closed ?? false)
		: false;

	return (
		<div className="relative flex min-h-0 flex-1 flex-col">
			<header className="shrink-0 px-6 pt-3 pb-1">
				{active ? (
					<button
						type="button"
						className="flex items-center gap-1.5 rounded-md text-ui-13 text-ink-2 transition-colors hover:text-ink"
						onClick={backToList}
					>
						<ArrowLeftIcon size={14} />
						<span>{t("channels.back")}</span>
					</button>
				) : (
					<div className="flex items-center justify-between gap-3">
						<h1 className="text-ui-15 font-semibold text-ink">{t("channels.title")}</h1>
						<ChannelFilterTabs />
					</div>
				)}
				{active && (
					<div className="mt-2 flex items-baseline gap-2">
						<h1 className="min-w-0 truncate text-ui-15 font-semibold text-ink">#{active.topic}</h1>
						{closed && (
							<span className="shrink-0 rounded-md bg-hover px-1.5 py-0.5 text-ui-11 text-ink-faint">
								{t("channels.closed")}
							</span>
						)}
					</div>
				)}
				{active && (
					<p className="mt-0.5 text-ui-11 text-ink-faint">
						{t("channels.subtitle", {
							project: active.projectName,
							count: messages?.length ?? 0,
						})}
					</p>
				)}
			</header>

			<div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 thin-scrollbar">
				{error && <p className="py-2 text-ui-12 text-err">{t("channels.loadFailed")}</p>}
				{!active && <ChannelGroups onOpen={openTopic} />}
				{active && <ChannelMessages messages={messages} environment={active.cwd} />}
			</div>
			{active && <ChannelComposer cwd={active.cwd} topic={active.topic} />}
		</div>
	);
}

/** 过滤分段：频道（active）/ 已归档（archived）/ 全部（all），对齐上游三档 */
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
					className={`rounded-md px-2 py-1 text-ui-11 transition-colors ${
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

/** 频道列表：铃铛 + 话题 + 活动时间，副标题 `项目 · 项目名 · N 条`（`pl-6` 对齐铃铛后的正文） */
function ChannelGroups({ onOpen }: { onOpen: (cwd: string, topic: string) => void }) {
	const t = useT();
	const groups = useChannelViewStore((s) => s.groups);
	const filter = useChannelViewStore((s) => s.filter);
	// 归档折叠在「已归档」档下；「频道」只看未关闭的，「全部」两档合并
	const visible = groups
		.map((group) => ({
			...group,
			channels: group.channels.filter((channel) =>
				filter === "all" ? true : filter === "archived" ? channel.closed : !channel.closed,
			),
		}))
		.filter((group) => group.channels.length > 0);
	if (visible.length === 0) {
		return <p className="py-6 text-ui-13 text-ink-faint">{t(`channels.empty_${filter}`)}</p>;
	}
	return (
		<div className="flex flex-col gap-4 pt-2">
			{visible.map((group) => (
				<section key={group.cwd} className="flex flex-col gap-0.5">
					<div className="truncate px-2 text-ui-11 text-ink-faint" title={group.cwd}>
						{group.projectName}
					</div>
					{group.channels.map((channel) => (
						<button
							key={`${group.cwd}:${channel.topic}`}
							type="button"
							className="w-full rounded-lg px-2 py-2 text-left transition-colors hover:bg-hover"
							onClick={() => void onOpen(group.cwd, channel.topic)}
						>
							<div className="flex items-center gap-2 text-ui-13 text-ink-2">
								<ChannelBell />
								<span className="min-w-0 flex-1 truncate">{channel.topic}</span>
								{channel.lastAt && (
									<span className="shrink-0 text-ui-11 text-ink-faint">{activityTime(channel.lastAt)}</span>
								)}
							</div>
							<div className="truncate pl-6 text-ui-11 text-ink-faint">
								{t("channels.subtitle", {
									project: group.projectName,
									count: channel.messageCount,
								})}
							</div>
						</button>
					))}
				</section>
			))}
		</div>
	);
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

/** 活动时间：今天显示时刻，其他显示月/日（与上游 `activityTime` 同规则） */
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
