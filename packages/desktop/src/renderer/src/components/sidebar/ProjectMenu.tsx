import type { MessageKey, Translate } from "../../i18n";
import { FolderOpenIcon, PencilIcon, PinIcon, TrashIcon } from "../icons";
import type { ContextMenuItem } from "../ui/ContextMenu";

/**
 * 项目 «⋯» 菜单项（左栏项目行 / 日常行的右键或 ⋯ 共用）。纯 builder，不持有状态；
 * 顺序：置顶 → 编辑项目（与悬停卡同一个入口）→ 在文件管理器打开 → 移除项目（危险项带分隔线）。
 * `onEdit` / `onReveal` / `onRemove` 不传就不出该项 —— 日常行没有项目管理语义。
 */
export function projectMenuItems(
	t: Translate,
	ops: {
		pinned: boolean;
		onTogglePin: () => void;
		/** 给了才出「编辑项目」（改名 / 源文件夹 / 移除） */
		onEdit?: () => void;
		/** 给了才出「在文件管理器打开」（按平台取词，见 revealCopy） */
		onReveal?: () => void;
		revealLabel?: MessageKey;
		onRemove?: () => void;
	},
): ContextMenuItem[] {
	return [
		{
			key: "pin",
			label: ops.pinned ? t("sidebar.unpin") : t("sidebar.pin"),
			icon: <PinIcon size={13} />,
			onSelect: ops.onTogglePin,
		},
		...(ops.onEdit
			? [
					{
						key: "edit",
						label: t("sidebar.editProject"),
						icon: <PencilIcon size={13} />,
						onSelect: ops.onEdit,
					} satisfies ContextMenuItem,
				]
			: []),
		...(ops.onReveal && ops.revealLabel
			? [
					{
						key: "reveal",
						label: t(ops.revealLabel),
						icon: <FolderOpenIcon size={13} />,
						onSelect: ops.onReveal,
					} satisfies ContextMenuItem,
				]
			: []),
		...(ops.onRemove
			? [
					{
						key: "remove",
						label: t("sidebar.removeProject"),
						icon: <TrashIcon size={13} />,
						separatorBefore: true,
						danger: true,
						onSelect: ops.onRemove,
					} satisfies ContextMenuItem,
				]
			: []),
	];
}
