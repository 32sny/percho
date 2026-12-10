import type { ChannelProjectGroup, ChannelSummary } from "@percho/shared";
import { useState } from "react";
import { useT } from "../../i18n";
import { useChannelViewStore } from "../../stores/channel-view";
import { ChannelBell } from "../channels/ChannelBell";

/**
 * 左栏「协作频道」（对齐上游：频道列表就在侧栏，主区域只显示选中频道的留言）。
 *
 * 两段：
 * - 协作频道：进行中的频道（`closed === false`）
 * - 已归档：`closed === true` 的频道，默认折叠，没有就不渲染
 *
 * 频道按项目隔离，跨项目时按项目名分组；换项目不丢列表（拉的是所有已知项目）。
 */
export function ChannelSection() {
	const t = useT();
	const groups = useChannelViewStore((s) => s.groups);
	const active = useChannelViewStore((s) => s.active);
	const view = useChannelViewStore((s) => s.view);
	const openTopic = useChannelViewStore((s) => s.openTopic);
	const setView = useChannelViewStore((s) => s.setView);

	const [expanded, setExpanded] = useState(true);
	const [archivedOpen, setArchivedOpen] = useState(false);

	const live = splitChannels(groups, false);
	const archived = splitChannels(groups, true);
	const liveCount = countOf(live);
	const archivedCount = countOf(archived);
	if (liveCount === 0 && archivedCount === 0) return null;

	const inChannels = view === "channels";

	return (
		<section className="mb-1">
			<button
				type="button"
				className={`flex h-9 w-full items-center gap-2 rounded-lg px-2 text-ui-14 font-medium transition-colors hover:bg-hover ${
					inChannels ? "text-ink" : "text-ink-2 hover:text-ink"
				}`}
				onClick={() => {
					// 首次点击进入频道视图并展开列表；已在频道视图时再点折叠列表
					if (!inChannels) setView("channels");
					setExpanded((prev) => (inChannels ? !prev : true));
				}}
				aria-expanded={expanded}
			>
				<span className="grid h-4 w-4 shrink-0 place-items-center text-ink-faint" aria-hidden="true">
					<ChannelBell />
				</span>
				<span className="min-w-0 flex-1 truncate text-left">{t("channels.title")}</span>
				{liveCount > 0 && <span className="shrink-0 text-ui-11 text-ink-faint">{liveCount}</span>}
			</button>

			{expanded && liveCount > 0 && (
				<ChannelGroupList groups={live} activeTopic={active?.topic ?? null} onOpen={openTopic} />
			)}

			{archivedCount > 0 && (
				<>
					<button
						type="button"
						className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-ui-13 text-ink-faint transition-colors hover:bg-hover hover:text-ink-2"
						onClick={() => setArchivedOpen((prev) => !prev)}
						aria-expanded={archivedOpen}
					>
						<span className="min-w-0 flex-1 truncate text-left">{t("channels.archived")}</span>
						<span className="shrink-0 text-ui-11">{archivedCount}</span>
					</button>
					{archivedOpen && (
						<ChannelGroupList groups={archived} activeTopic={active?.topic ?? null} onOpen={openTopic} />
					)}
				</>
			)}
		</section>
	);
}

/** 按 closed 拆成进行中 / 已归档两组，并丢掉空项目 */
function splitChannels(groups: ChannelProjectGroup[], wantClosed: boolean): ChannelProjectGroup[] {
	return groups
		.map((group) => ({
			...group,
			channels: group.channels.filter((channel) => channel.closed === wantClosed),
		}))
		.filter((group) => group.channels.length > 0);
}

function countOf(groups: ChannelProjectGroup[]): number {
	return groups.reduce((sum, group) => sum + group.channels.length, 0);
}

/** 频道行：铃铛 + 话题 + 右侧活动时间；副标题缩进对齐话题（`pl-6`），与上游一致 */
function ChannelGroupList({
	groups,
	activeTopic,
	onOpen,
}: {
	groups: ChannelProjectGroup[];
	activeTopic: string | null;
	onOpen: (cwd: string, topic: string) => void;
}) {
	const t = useT();
	return (
		<div className="flex flex-col gap-1 pb-1">
			{groups.map((group) => (
				<div key={group.cwd} className="flex flex-col">
					{groups.length > 1 && (
						<div className="truncate px-2 py-0.5 text-ui-11 text-ink-faint" title={group.cwd}>
							{group.projectName}
						</div>
					)}
					{group.channels.map((channel) => (
						<ChannelRow
							key={`${group.cwd}:${channel.topic}`}
							channel={channel}
							projectName={group.projectName}
							active={channel.topic === activeTopic}
							onOpen={() => void onOpen(group.cwd, channel.topic)}
						/>
					))}
				</div>
			))}
			{groups.length === 0 && <span className="px-2 text-ui-11 text-ink-faint">{t("channels.empty")}</span>}
		</div>
	);
}

function ChannelRow({
	channel,
	projectName,
	active,
	onOpen,
}: {
	channel: ChannelSummary;
	projectName: string;
	active: boolean;
	onOpen: () => void;
}) {
	const t = useT();
	return (
		<button
			type="button"
			className={`w-full rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-hover ${active ? "bg-hover" : ""}`}
			onClick={onOpen}
		>
			<div className="flex items-center gap-2 text-ui-13 text-ink-2">
				<ChannelBell />
				<span className="min-w-0 flex-1 truncate">{channel.topic}</span>
				{channel.lastAt && (
					<span className="shrink-0 text-ui-11 text-ink-faint">{activityTime(channel.lastAt)}</span>
				)}
			</div>
			<div className="truncate pl-6 text-ui-11 text-ink-faint">
				{channel.closed
					? t("channels.closed")
					: t("channels.subtitle", { project: projectName, count: channel.messageCount })}
			</div>
		</button>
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
