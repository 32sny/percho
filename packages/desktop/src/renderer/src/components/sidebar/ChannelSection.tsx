import type { ChannelProjectGroup, ChannelSummary } from "@percho/shared";
import { useState } from "react";
import { getPi } from "../../api";
import { type Translate, useT } from "../../i18n";
import { hasMoreSessions, visibleSessions } from "../../lib/sidebar-visible-count";
import { type ChannelFilter, useChannelViewStore } from "../../stores/channel-view";
import { useProjectsStore } from "../../stores/projects";
import { pushToast } from "../../stores/toasts";
import { ChannelBell } from "../channels/ChannelBell";
import { ChevronDownIcon, CopyIcon, PencilIcon, TrashIcon } from "../icons";
import { RenamePopover } from "../session/RenamePopover";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import type { ContextMenuItem } from "../ui/ContextMenu";
import { ContextMenu } from "../ui/ContextMenu";
import type { MenuAnchor } from "../ui/place-menu";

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
	const refresh = useChannelViewStore((s) => s.refresh);

	const [expanded, setExpanded] = useState(true);
	// 「显示更多」点击次数：与项目分组同一套纯函数（6 + 16 × n），只活在内存里
	const [moreClicks, setMoreClicks] = useState(0);
	// 新建频道：就地输入行（不弹窗），创建后自动选中并切到频道视图
	const [creating, setCreating] = useState(false);
	const [draft, setDraft] = useState("");
	const [error, setError] = useState<string | null>(null);
	// 新建落点：默认跟随侧栏选中项目，可在创建行里改（否则「写个名字就跑到别的项目」很困惑）
	const [targetCwd, setTargetCwd] = useState("");
	// 频道右键菜单：只做删除与复制路径（重命名涉及改目录名与订阅名对齐，暂不做）
	const [menu, setMenu] = useState<{ entry: ChannelEntry; anchor: MenuAnchor } | null>(null);
	const [deleting, setDeleting] = useState<ChannelEntry | null>(null);
	// 重命名：锚在行上展开输入浮层（复用会话的 RenamePopover）
	const [renaming, setRenaming] = useState<{ entry: ChannelEntry; anchor: MenuAnchor } | null>(null);
	const total = groups.reduce((sum, group) => sum + group.channels.length, 0);
	const inChannels = view === "channels";
	// 扁平化（跨项目连续排列）后再分页：与项目分组同一套 6 + 16 × n 规则
	const all = flattenChannels(groups, filter);
	const page = visibleSessions(all, moreClicks);
	const hasMore = hasMoreSessions(all.length, moreClicks);

	return (
		<section className="mb-1 flex flex-col">
			<div className="group/nav flex h-9 items-center rounded-lg transition-colors hover:bg-hover">
				<button
					type="button"
					className={`flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-ui-14 font-medium transition-colors ${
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
				<button
					type="button"
					className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-faint opacity-0 transition-opacity group-hover/nav:opacity-100 hover:bg-hover hover:text-ink-2 focus-visible:opacity-100"
					onClick={() => {
						if (!inChannels) setView("channels");
						setExpanded(true);
						setCreating(true);
						setDraft("");
						setError(null);
						setTargetCwd(groupCwd(groups));
					}}
					aria-label={t("channels.create")}
					title={t("channels.create")}
				>
					<svg
						width="14"
						height="14"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						strokeWidth="2"
						strokeLinecap="round"
						aria-hidden="true"
					>
						<path d="M12 5v14M5 12h14" />
					</svg>
				</button>
			</div>

			{inChannels && expanded && (
				<div className="flex flex-col gap-1 pt-1 pl-1">
					{creating && (
						<form
							className="flex flex-col gap-1 px-1"
							onSubmit={(event) => {
								event.preventDefault();
								const topic = draft.trim();
								if (!topic) return;
								void (async () => {
									const cwd = targetCwd || groupCwd(groups);
									const result = await getPi().createChannel({ cwd, topic });
									if (!result.ok) {
										setError(result.error ?? t("channels.createFailed"));
										return;
									}
									setCreating(false);
									setDraft("");
									setError(null);
									await refresh();
									await openTopic(cwd, topic);
								})();
							}}
						>
							<div className="flex items-center gap-1">
								<input
									className="h-8 min-w-0 flex-1 rounded-md bg-hover px-2 text-ui-13 text-ink outline-none placeholder:text-ink-faint"
									placeholder={t("channels.createPlaceholder")}
									value={draft}
									onChange={(event) => {
										setDraft(event.target.value);
										setError(null);
									}}
									onKeyDown={(event) => {
										if (event.key === "Escape") {
											setCreating(false);
											setDraft("");
											setError(null);
										}
									}}
								/>
								<button
									type="submit"
									className="h-8 shrink-0 rounded-md bg-ink px-2 text-ui-11 text-on-ink transition-opacity disabled:opacity-30"
									disabled={!draft.trim()}
								>
									{t("channels.createSubmit")}
								</button>
							</div>
							<ProjectPicker
								value={targetCwd || groupCwd(groups)}
								options={knownProjectCwds()}
								onPick={(cwd) => setTargetCwd(cwd)}
							/>
							{error && <span className="px-1 text-ui-11 text-err">{error}</span>}
						</form>
					)}
					<ChannelFilterTabs onChange={() => setMoreClicks(0)} />
					{all.length === 0 ? (
						<p className="px-2 py-2 text-ui-11 text-ink-faint">{t(`channels.empty_${filter}`)}</p>
					) : (
						page.map((entry) => {
							const isActive = active?.cwd === entry.cwd && active?.topic === entry.channel.topic;
							return (
								<button
									key={`${entry.cwd}:${entry.channel.topic}`}
									type="button"
									className={`w-full rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-hover ${
										isActive ? "bg-hover" : ""
									}`}
									onClick={() => void openTopic(entry.cwd, entry.channel.topic)}
									onContextMenu={(event) => {
										event.preventDefault();
										const rect = event.currentTarget.getBoundingClientRect();
										setMenu({
											entry,
											anchor: {
												left: rect.left,
												top: rect.top,
												width: rect.width,
												height: rect.height,
											},
										});
									}}
								>
									<div className="flex items-center gap-2 text-ui-13 text-ink-2">
										<ChannelBell />
										<span className="min-w-0 flex-1 truncate">{entry.channel.topic}</span>
										{entry.channel.lastAt && (
											<span className="shrink-0 text-ui-11 text-ink-faint">
												{activityTime(entry.channel.lastAt)}
											</span>
										)}
									</div>
									<div className="truncate pl-6 text-ui-11 text-ink-faint">
										{t("channels.subtitle", {
											project: entry.projectName,
											count: entry.channel.subscribers,
										})}
									</div>
								</button>
							);
						})
					)}
					{hasMore && (
						<button
							type="button"
							className="flex h-[31px] w-full items-center rounded-[7px] pl-[30px] text-left text-ui-12 text-ink-faint transition-colors hover:bg-hover hover:text-ink-2"
							onClick={() => setMoreClicks((prev) => prev + 1)}
						>
							{t("sidebar.showMore")}
						</button>
					)}
				</div>
			)}
			{menu && (
				<ContextMenu
					anchor={menu.anchor}
					onClose={() => setMenu(null)}
					items={channelMenuItems(t, {
						onRename: () => {
							setRenaming({ entry: menu.entry, anchor: menu.anchor });
							setMenu(null);
						},
						onCopyPath: () => {
							void navigator.clipboard.writeText(
								`${menu.entry.cwd}/.local/agent-work/channel/${menu.entry.channel.topic}`,
							);
							setMenu(null);
						},
						onDelete: () => {
							setDeleting(menu.entry);
							setMenu(null);
						},
					})}
				/>
			)}
			{renaming && (
				<RenamePopover
					anchor={renaming.anchor}
					value={renaming.entry.channel.topic}
					onCancel={() => setRenaming(null)}
					onCommit={(name) => {
						const target = renaming.entry;
						const next = name.trim();
						setRenaming(null);
						if (!next || next === target.channel.topic) return;
						void (async () => {
							const result = await getPi().renameChannel({
								cwd: target.cwd,
								from: target.channel.topic,
								to: next,
							});
							if (!result.ok) {
								pushToast("error", "channels.renameFailed");
								return;
							}
							await refresh();
							// 改的正是当前打开的频道：跟到新名字，否则静默退回列表
							if (active?.cwd === target.cwd && active?.topic === target.channel.topic) {
								await openTopic(target.cwd, next);
							}
							// 订阅按旧名登记，宿主演不了：必须明确告知要重新订阅
							pushToast("warning", "channels.renameSubscribersNotice");
						})();
					}}
				/>
			)}
			{deleting && (
				<ConfirmDialog
					title={t("channels.deleteChannel")}
					description={t("channels.deleteChannelConfirm", { topic: deleting.channel.topic })}
					confirmLabel={t("channels.deleteChannel")}
					cancelLabel={t("common.cancel")}
					danger
					onCancel={() => setDeleting(null)}
					onConfirm={() => {
						const target = deleting;
						setDeleting(null);
						void (async () => {
							const result = await getPi().deleteChannel({ cwd: target.cwd, topic: target.channel.topic });
							if (!result.ok) {
								pushToast("error", "channels.deleteFailed");
								return;
							}
							// 删掉的正是当前打开的那个：退出到聊天，避免停在已不存在的频道
							if (active?.cwd === target.cwd && active?.topic === target.channel.topic) {
								useChannelViewStore.getState().backToList();
							}
							await refresh();
						})();
					}}
				/>
			)}
		</section>
	);
}

/**
 * 频道右键菜单项：与 `projectMenuItems` / 会话菜单同一套规格
 * （`ContextMenu` 内置 `h-[30px] gap-[10px] px-2 text-ui-13` + 左侧 13px 单色图标，见 docs/ui.md）。
 */
function channelMenuItems(
	t: Translate,
	ops: { onRename: () => void; onCopyPath: () => void; onDelete: () => void },
): ContextMenuItem[] {
	return [
		{
			key: "rename",
			label: t("channels.rename"),
			icon: <PencilIcon size={13} />,
			onSelect: ops.onRename,
		},
		{
			key: "copy-path",
			label: t("channels.copyChannelPath"),
			icon: <CopyIcon size={13} />,
			onSelect: ops.onCopyPath,
		},
		{
			key: "delete",
			label: t("channels.deleteChannel"),
			icon: <TrashIcon size={13} />,
			separatorBefore: true,
			danger: true,
			onSelect: ops.onDelete,
		},
	];
}

/** 已知项目：会话目录里的 cwd ∪ 手动添加的项目（与频道列表同一来源） */
function knownProjectCwds(): string[] {
	const { allSessions, addedProjects } = useProjectsStore.getState();
	const set = new Set<string>(addedProjects);
	for (const session of allSessions) {
		if (session.cwd) set.add(session.cwd);
	}
	return [...set];
}

/**
 * 「建到：<项目>」选择：**表单内联展开**，不用悬浮层。
 *
 * 侧栏窄且滚动容器会裁剪，`Dropdown` 又是向上展开的（原本给 Composer 用），放在这里会盖住会话列表。
 * 内联列表不参与定位，天然不受裁剪影响。
 */
function ProjectPicker({
	value,
	options,
	onPick,
}: {
	value: string;
	options: string[];
	onPick: (cwd: string) => void;
}) {
	const t = useT();
	const [open, setOpen] = useState(false);

	if (options.length <= 1) {
		return (
			<span className="px-1 text-ui-11 text-ink-faint">
				{t("channels.createTarget", { project: projectNameOf(value) })}
			</span>
		);
	}

	return (
		<div className="flex flex-col gap-1 px-1">
			<button
				type="button"
				className="flex items-center gap-1 self-start rounded-md px-1 text-ui-11 text-ink-faint transition-colors hover:text-ink-2"
				onClick={() => setOpen((prev) => !prev)}
				aria-expanded={open}
			>
				<span className="truncate">{t("channels.createTarget", { project: projectNameOf(value) })}</span>
				<ChevronDownIcon />
			</button>
			{open && (
				<div className="flex flex-col rounded-md bg-surface p-0.5 shadow-pop">
					{options.map((cwd) => (
						<button
							key={cwd}
							type="button"
							className={`truncate rounded px-2 py-1 text-left text-ui-12 transition-colors hover:bg-hover ${
								cwd === value ? "text-ink" : "text-ink-2"
							}`}
							onClick={() => {
								onPick(cwd);
								setOpen(false);
							}}
						>
							{projectNameOf(cwd)}
						</button>
					))}
				</div>
			)}
		</div>
	);
}

/** 项目名（cwd 最后一段），用于「建到：X」提示 */
function projectNameOf(cwd: string): string {
	return cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd;
}

/** 新频道建在哪个项目下：沿用当前所选项目；没有项目时退回第一个有频道的项目 */
function groupCwd(groups: ChannelProjectGroup[]): string {
	return useProjectsStore.getState().selectedCwd ?? groups[0]?.cwd ?? "";
}

/** 三档：频道（进行中）/ 已归档 / 全部 */
function ChannelFilterTabs({ onChange }: { onChange: () => void }) {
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
					onClick={() => {
						setFilter(value);
						onChange();
					}}
					aria-pressed={filter === value}
				>
					{t(`channels.${value}`)}
				</button>
			))}
		</div>
	);
}

/** 按三档过滤，跨项目扁平化（分页作用在整个频道序列上，而不是每个项目各 6 条） */
/** 扁平化的频道条目（跨项目连续排列，供分页与右键菜单使用） */
type ChannelEntry = { cwd: string; projectName: string; channel: ChannelSummary };

function flattenChannels(groups: ChannelProjectGroup[], filter: ChannelFilter): ChannelEntry[] {
	return groups.flatMap((group) =>
		group.channels
			.filter((channel) =>
				filter === "all" ? true : filter === "archived" ? channel.closed : !channel.closed,
			)
			.map((channel) => ({ cwd: group.cwd, projectName: group.projectName, channel })),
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
