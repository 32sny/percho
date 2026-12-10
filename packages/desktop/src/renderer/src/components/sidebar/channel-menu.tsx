import type { ChannelProjectGroup, ChannelSummary } from "@percho/shared";
import type { ChannelFilter } from "../../stores/channel-view";
import { CopyIcon, PencilIcon, TrashIcon } from "../icons";
import type { ContextMenuItem } from "../ui/ContextMenu";

/**
 * 频道侧栏的纯逻辑：过滤/扁平化、菜单项构造、名字展示。
 *
 * 抽出来是为了可测：`ChannelSection` 里有 hooks 与大量 JSX，而这些规则
 * （尤其「菜单项必须带 13px 图标」，docs/ui.md 明确禁止裸文字列表）值得单独锁住。
 */

/** 扁平化的频道条目（跨项目连续排列，供分页与右键菜单使用） */
export interface ChannelEntry {
	cwd: string;
	projectName: string;
	channel: ChannelSummary;
}

/** 按三档过滤，跨项目扁平化（分页作用在整个频道序列上，而不是每个项目各 6 条） */
export function flattenChannels(groups: ChannelProjectGroup[], filter: ChannelFilter): ChannelEntry[] {
	return groups.flatMap((group) =>
		group.channels
			.filter((channel) =>
				filter === "all" ? true : filter === "archived" ? channel.closed : !channel.closed,
			)
			.map((channel) => ({ cwd: group.cwd, projectName: group.projectName, channel })),
	);
}

/** 项目名（cwd 最后一段），用于「建到：X」提示 */
export function projectNameOf(cwd: string): string {
	return cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd;
}

/**
 * 频道右键菜单项：与 `projectMenuItems` / 会话菜单同一套规格
 * —— `ContextMenu` 内置 `h-[30px] gap-[10px] px-2 text-ui-13` + 左侧 13px 单色图标，
 * 漏图标会让它比会话菜单矮一截（docs/ui.md「禁止裸文字列表」）。
 */
export function channelMenuItems(
	t: (key: "channels.rename" | "channels.copyChannelPath" | "channels.deleteChannel") => string,
	ops: { onRename: () => void; onCopyPath: () => void; onDelete: () => void },
): ContextMenuItem[] {
	return [
		{ key: "rename", label: t("channels.rename"), icon: <PencilIcon size={13} />, onSelect: ops.onRename },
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
