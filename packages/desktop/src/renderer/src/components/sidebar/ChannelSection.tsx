import type { ChannelProjectGroup } from "@percho/shared";
import { useState } from "react";
import { useT } from "../../i18n";
import { type ChannelFilter, useChannelViewStore } from "../../stores/channel-view";
import { ChannelBell } from "../channels/ChannelBell";

/**
 * 左栏「协作频道」：导航行 + 展开后的「三档过滤 + 频道列表」。
 *
 * 三档（频道 / 已归档 / 全部）就放在侧栏里（对齐上游形态）；点某个频道后，
 * 留言在主区域显示（见 `ChannelPane`）。
 *
 * 空数据也保留入口：否则「没数据显示不了入口 → 点不了进不去 → 不进入就不拉数据」会死锁。
 */
export function ChannelSection() {
	const t = useT();
	const groups = useChannelViewStore((s) => s.groups);
	const view = useChannelViewStore((s) => s.view);
	const setView = useChannelViewStore((s) => s.setView);
	const filter = useChannelViewStore((s) => s.filter);
	const active = useChannelViewStore((s) => s.active);
	const openTopic = useChannelViewStore((s) => s.openTopic);

	const [expanded, setExpanded] = useState(true);
	const total = groups.reduce((sum, group) => sum + group.channels.length, 0);
	const inChannels = view === "channels";
	const visible = filterGroups(groups, filter);

	return (
		<section className="mb-1 flex flex-col">
			<button
				type="button"
				className={`flex h-9 w-full items-center gap-2 rounded-lg px-2 text-ui-14 font-medium transition-colors hover:bg-hover ${
					inChannels ? "text-ink" : "text-ink-2 hover:text-ink"
				}`}
				onClick={() => {
					if (!inChannels) setView("channels");
					setExpanded((prev) => (inChannels ? !prev : true));
				}}
				aria-expanded={expanded}
			>
				<span className="grid h-4 w-4 shrink-0 place-items-center text-ink-faint" aria-hidden="true">
					<ChannelBell />
				</span>
				<span className="min-w-0 flex-1 truncate text-left">{t("channels.title")}</span>
				{total > 0 && <span className="shrink-0 text-ui-11 text-ink-faint">{total}</span>}
			</button>

			{inChannels && expanded && (
				<div className="flex flex-col gap-1 pt-1 pl-1">
					<ChannelFilterTabs />
					{visible.length === 0 ? (
						<p className="px-2 py-2 text-ui-11 text-ink-faint">{t(`channels.empty_${filter}`)}</p>
					) : (
						visible.map((group) => (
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
											className={`w-full rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-hover ${
												isActive ? "bg-hover" : ""
											}`}
											onClick={() => void openTopic(group.cwd, channel.topic)}
										>
											<div className="flex items-center gap-2 text-ui-13 text-ink-2">
												<ChannelBell />
												<span className="min-w-0 flex-1 truncate">{channel.topic}</span>
												{channel.lastAt && (
													<span className="shrink-0 text-ui-11 text-ink-faint">
														{activityTime(channel.lastAt)}
													</span>
												)}
											</div>
											<div className="truncate pl-6 text-ui-11 text-ink-faint">
												{t("channels.subtitle", {
													project: group.projectName,
													count: channel.messageCount,
												})}
											</div>
										</button>
									);
								})}
							</div>
						))
					)}
				</div>
			)}
		</section>
	);
}

/** 三档：频道（进行中）/ 已归档 / 全部 */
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
					className={`flex-1 rounded-md px-1.5 py-1 text-ui-11 transition-colors ${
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

/** 活动时间：今天显示时刻，其他显示月/日 */
function activityTime(at: string): string {
	const date = new Date(at);
	if (Number.isNaN(date.getTime())) return at.slice(0, 5);
	return date.toDateString() === new Date().toDateString()
		? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
		: date.toLocaleDateString(undefined, { month: "numeric", day: "numeric" });
}
