import { useT } from "../../i18n";
import { useChannelViewStore } from "../../stores/channel-view";
import { ChannelBell } from "../channels/ChannelBell";

/**
 * 左栏「协作频道」导航行（对齐上游）：只做入口，频道目录在频道视图的左侧栏。
 *
 * 不做侧栏内联列表：频道视图本身已有 master-detail 的目录栏（带三档过滤），
 * 两处都列会重复，且侧栏与会话列表争视觉层级。
 *
 * 空数据也保留入口：否则「没数据显示不了入口 → 点不了进不去 → 不进入就不拉数据」会死锁。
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
				<ChannelBell />
			</span>
			<span className="min-w-0 flex-1 truncate text-left">{t("channels.title")}</span>
			{total > 0 && <span className="shrink-0 text-ui-11 text-ink-faint">{total}</span>}
		</button>
	);
}
