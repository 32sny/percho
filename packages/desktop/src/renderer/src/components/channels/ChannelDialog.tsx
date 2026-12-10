import type { ChannelMessage, ChannelSummary } from "@percho/shared";
import { useEffect } from "react";
import { useT } from "../../i18n";
import { useChannelViewStore } from "../../stores/channel-view";

/**
 * 频道只读视图（一期）：列表 ↔ 单个频道的消息流。
 *
 * 刷新走页面级轮询（2s），Dialog 关闭即停 —— 不订阅 watcher 事件，
 * 因为 watcher 生命周期服务于唤醒机制，为 UI 刷新去动它风险不对等（决策 3）。
 */
export function ChannelDialog() {
	const t = useT();
	const open = useChannelViewStore((s) => s.open);
	const cwd = useChannelViewStore((s) => s.cwd);
	const channels = useChannelViewStore((s) => s.channels);
	const messages = useChannelViewStore((s) => s.messages);
	const activeTopic = useChannelViewStore((s) => s.activeTopic);
	const error = useChannelViewStore((s) => s.error);
	const setOpen = useChannelViewStore((s) => s.setOpen);
	const refresh = useChannelViewStore((s) => s.refresh);
	const openTopic = useChannelViewStore((s) => s.openTopic);
	const backToList = useChannelViewStore((s) => s.backToList);

	// 页面级轮询：只在打开时跑
	useEffect(() => {
		if (!open) return;
		const timer = setInterval(() => void refresh(), 2000);
		return () => clearInterval(timer);
	}, [open, refresh]);

	// Esc 关闭（与 SettingsDialog 一致：遮罩不绑定点击，避免静态元素事件处理器）
	useEffect(() => {
		if (!open) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpen(false);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open, setOpen]);

	if (!open) return null;

	return (
		<div className="fixed inset-0 z-40 flex items-center justify-center bg-ink/20" role="dialog" aria-modal>
			<div className="flex h-[70vh] w-[720px] flex-col overflow-hidden rounded-xl bg-surface shadow-dialog">
				<div className="flex shrink-0 items-center justify-between px-4 py-3">
					<div className="flex items-center gap-2">
						{activeTopic && (
							<button
								type="button"
								className="rounded-lg px-2 py-1 text-ui-12 text-ink-faint transition-colors hover:bg-hover hover:text-ink-2"
								onClick={backToList}
							>
								{t("channels.back")}
							</button>
						)}
						<h2 className="text-ui-14 leading-[calc(1.25_/_0.875)] font-semibold text-ink">
							{activeTopic ? `#${activeTopic}` : t("channels.title")}
						</h2>
						{/* 频道按项目隔离：不标出看的是哪个项目，空列表会被误认为“没有频道” */}
						{cwd && (
							<span className="max-w-[260px] truncate text-ui-12 text-ink-faint" title={cwd}>
								{cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd}
							</span>
						)}
					</div>
					<button
						type="button"
						className="rounded-lg px-2 py-1 text-ink-faint transition-colors hover:bg-hover hover:text-ink-2"
						onClick={() => setOpen(false)}
						aria-label={t("common.close")}
					>
						✕
					</button>
				</div>

				<div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 thin-scrollbar">
					{error && <p className="py-2 text-ui-12 text-danger">{t("channels.loadFailed")}</p>}
					{!cwd && <p className="py-6 text-ui-13 text-ink-faint">{t("channels.noProject")}</p>}
					{cwd && messages === null && <ChannelList channels={channels} onOpen={openTopic} />}{" "}
					{cwd && messages !== null && <ChannelMessages topic={activeTopic ?? ""} messages={messages} />}
				</div>
			</div>
		</div>
	);
}

function ChannelList({ channels, onOpen }: { channels: ChannelSummary[]; onOpen: (topic: string) => void }) {
	const t = useT();
	if (channels.length === 0) {
		return <p className="py-6 text-ui-13 text-ink-faint">{t("channels.empty")}</p>;
	}
	return (
		<ul className="flex flex-col gap-1">
			{channels.map((channel) => (
				<li key={channel.topic}>
					<button
						type="button"
						className="flex w-full flex-col gap-1 rounded-lg px-3 py-2 text-left transition-colors hover:bg-hover"
						onClick={() => void onOpen(channel.topic)}
					>
						<div className="flex items-baseline justify-between gap-3">
							<span className="truncate text-ui-13 text-ink">#{channel.topic}</span>
							<span className="shrink-0 text-ui-12 text-ink-faint">
								{channel.closed ? t("channels.closed") : `${channel.messageCount} ${t("channels.messages")}`}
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
