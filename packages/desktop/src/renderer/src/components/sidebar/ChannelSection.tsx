import { useT } from "../../i18n";
import { useChannelViewStore } from "../../stores/channel-view";
import { ChannelIcon } from "../icons";

/**
 * 左栏「协作频道」导航行（对齐上游：单个入口，频道列表在主区域展开）。
 *
 * 为什么不在侧栏直接列频道：上游也是这样——侧栏只放一个导航行，
 * 频道列表（含项目、订阅、归档）在主区域用独立的头部分组展示。
 * 侧栏内联列表会与会话列表争夺视觉层级，且跨项目后条目会迅速变长。
 */
export function ChannelSection() {
	const t = useT();
	const groups = useChannelViewStore((s) => s.groups);
	const view = useChannelViewStore((s) => s.view);
	const setView = useChannelViewStore((s) => s.setView);

	const total = groups.reduce((sum, group) => sum + group.channels.length, 0);
	const active = view === "channels";

	return (
		<button
			type="button"
			className={`mb-1 flex h-9 w-full items-center gap-2 rounded-lg px-2 text-ui-14 font-medium transition-colors hover:bg-hover ${
				active ? "text-ink" : "text-ink-2 hover:text-ink"
			}`}
			onClick={() => setView(active ? "chat" : "channels")}
			aria-pressed={active}
		>
			<span className="grid h-4 w-4 shrink-0 place-items-center text-ink-faint" aria-hidden="true">
				<ChannelIcon size={13} />
			</span>
			<span className="min-w-0 flex-1 truncate text-left">{t("channels.title")}</span>
			{total > 0 && <span className="shrink-0 text-ui-11 text-ink-faint">{total}</span>}
		</button>
	);
}
