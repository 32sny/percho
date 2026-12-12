import type { ChannelMessage } from "@percho/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { getPi } from "../../api";
import { useT } from "../../i18n";
import { useChannelViewStore } from "../../stores/channel-view";
import { pushToast } from "../../stores/toasts";
import { ArrowLeftIcon, ArrowUpIcon } from "../icons";
import { Tooltip } from "../ui/Tooltip";
import { ChannelAvatar } from "./ChannelAvatar";

/**
 * Esc 退一级：先退话题回列表，再按回聊天（与左上返回按钮同语义）。
 * 不抢的三种情况：在输入框/可编辑区里打字、右键菜单或弹窗已开着（它们自己处理 Esc）、
 * 输入法候选期（isComposing）。
 */
function useChannelEscape() {
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
			const target = event.target;
			if (
				target instanceof HTMLElement &&
				(target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
			) {
				return;
			}
			if (document.querySelector('[role="menu"], [role="dialog"]')) return;
			if (useChannelViewStore.getState().escape()) event.preventDefault();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);
}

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
	useChannelEscape();
	const messages = useChannelViewStore((s) => s.messages);
	const groups = useChannelViewStore((s) => s.groups);
	const setView = useChannelViewStore((s) => s.setView);

	// 当前频道的元信息（关闭态与订阅数）：0 订阅 = 留言不会触发任何回复，必须在界面上说清楚
	const activeMeta = active
		? groups.find((group) => group.cwd === active.cwd)?.channels.find((c) => c.topic === active.topic)
		: undefined;
	const activeSubscribers = activeMeta?.subscribers ?? 0;

	// 回到底部：离底超过一屏的 1/3 才浮出按钮，避免短内容时抖
	const scrollRef = useRef<HTMLDivElement | null>(null);
	const [atBottom, setAtBottom] = useState(true);
	const [showJump, setShowJump] = useState(false);

	const syncBottom = useCallback(() => {
		const el = scrollRef.current;
		if (!el) return;
		const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
		setAtBottom(distance < 24);
		setShowJump(distance > el.clientHeight / 3);
	}, []);

	const jumpToBottom = useCallback(() => {
		const el = scrollRef.current;
		if (!el) return;
		el.scrollTo({
			top: el.scrollHeight,
			behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
		});
	}, []);

	// 切频道先贴底；新留言到达时「原本就在底部」才跟着走，不打断向上翻历史的阅读
	// biome-ignore lint/correctness/useExhaustiveDependencies: 只依赖切换目标与条数，故意不绑 atBottom
	useEffect(() => {
		if (atBottom) jumpToBottom();
	}, [active?.cwd, active?.topic, messages?.length]);

	return (
		<div className="relative flex min-h-0 flex-1 flex-col">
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
							{closed && (
								<span className="shrink-0 rounded-md bg-hover px-1.5 py-0.5 text-ui-11 text-ink-faint">
									{t("channels.closed")}
								</span>
							)}
						</div>
						<p className="mt-0.5 text-ui-11 text-ink-faint">
							{t("channels.subtitle", { project: active.projectName, count: activeSubscribers })}
						</p>
					</header>
					<div
						ref={scrollRef}
						onScroll={syncBottom}
						className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 thin-scrollbar"
					>
						{activeSubscribers === 0 && (
							<div className="mt-2 flex flex-col gap-1.5 rounded-lg bg-hover px-3 py-2">
								<p className="text-ui-11 leading-relaxed text-ink-dim">{t("channels.noSubscribers")}</p>
								<CopySubscribeButton topic={active.topic} />
							</div>
						)}
						<ChannelMessages messages={messages} environment={active.cwd} />
					</div>
					{showJump && (
						<button
							type="button"
							onClick={jumpToBottom}
							className="absolute bottom-[104px] left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-surface/95 px-3 py-1.5 text-ui-12 leading-[calc(1_/_0.75)] text-ink-2 shadow-pop backdrop-blur transition-colors hover:bg-hover"
							aria-label={t("message.scrollToBottom")}
						>
							<svg
								width="13"
								height="13"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								strokeWidth="2"
								strokeLinecap="round"
								strokeLinejoin="round"
								aria-hidden="true"
							>
								<path d="M12 5v14" />
								<path d="m19 12-7 7-7-7" />
							</svg>
							{t("message.scrollToBottom")}
						</button>
					)}
					{closed ? (
						<div className="shrink-0 px-6 pb-3">
							<p className="mx-auto max-w-[760px] rounded-[20px] border-[0.5px] border-border bg-surface px-4 py-3 text-ui-13 text-ink-faint">
								{t("channels.archivedReadOnly")}
							</p>
						</div>
					) : (
						<ChannelComposer cwd={active.cwd} topic={active.topic} />
					)}
				</>
			) : (
				<p className="px-6 py-6 text-ui-13 text-ink-faint">{t("channels.pickHint")}</p>
			)}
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

/**
 * 「复制订阅指令」：无订阅者时给可复制的指令，贴到任意聊天里让 AI 订阅该频道。
 * 比让用户自己回忆工具名更省事——订阅是 AI 动作，用户侧唯一能做的就是「说一句」。
 */
function CopySubscribeButton({ topic }: { topic: string }) {
	const t = useT();
	const [copied, setCopied] = useState(false);
	return (
		<button
			type="button"
			className="self-start rounded-md bg-surface px-2 py-1 text-ui-11 text-ink-2 shadow-soft transition-colors hover:bg-hover hover:text-ink"
			onClick={() => {
				void navigator.clipboard.writeText(t("channels.subscribeCommand", { topic })).then(() => {
					setCopied(true);
					window.setTimeout(() => setCopied(false), 1500);
				});
			}}
		>
			{copied ? t("channels.copied") : t("channels.copySubscribeHint")}
		</button>
	);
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
			const result = await getPi().postChannelMessage({ cwd, topic, message });
			if (!result.ok) {
				pushToast("error", "channels.postFailed");
				return;
			}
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
