import { useCallback, useEffect, useState } from "react";
import { getPi } from "../../api";
import { useT } from "../../i18n";
import { pushToast } from "../../stores/toasts";

/**
 * 设置 → 联网搜索：Tavily 独立凭据。
 *
 * 为什么要有这一页：搜索工具只在**配置了 key** 时才注册（见 backend `tools/websearch/config.ts`），
 * 手改 `~/.pi/agent/web-search.json` 门槛太高；这里让用户看得见「有没有配」并直接改。
 *
 * 明文只在输入框里出现一次，读接口只回打码前缀；改动对**已存在的会话不生效**，需新会话。
 */
export function WebSearchCard() {
	const t = useT();
	const [configured, setConfigured] = useState<boolean | null>(null);
	const [keyHint, setKeyHint] = useState<string | null>(null);
	const [draft, setDraft] = useState("");
	const [busy, setBusy] = useState(false);

	const refresh = useCallback(async () => {
		const status = await getPi().getWebSearchStatus();
		setConfigured(status.configured);
		setKeyHint(status.keyHint);
	}, []);

	useEffect(() => {
		void refresh().catch(() => setConfigured(false));
	}, [refresh]);

	const save = async () => {
		const apiKey = draft.trim();
		if (!apiKey || busy) return;
		setBusy(true);
		try {
			await getPi().setWebSearchKey({ apiKey });
			setDraft("");
			await refresh();
			pushToast("info", "settings.websearch.saved");
		} catch {
			pushToast("error", "settings.websearch.saveFailed");
		} finally {
			setBusy(false);
		}
	};

	const clear = async () => {
		if (busy) return;
		setBusy(true);
		try {
			await getPi().setWebSearchKey({ apiKey: null });
			await refresh();
			pushToast("info", "settings.websearch.cleared");
		} catch {
			pushToast("error", "settings.websearch.saveFailed");
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="flex flex-col gap-3">
			<div>
				<h2 className="text-ui-14 font-medium text-ink">{t("settings.websearch.title")}</h2>
				<p className="mt-1 text-ui-12 leading-relaxed text-ink-faint">{t("settings.websearch.desc")}</p>
			</div>

			<div className="flex items-center gap-2">
				<span className="text-ui-12 text-ink-dim">{t("settings.websearch.status")}</span>
				<span className="text-ui-12 text-ink">
					{configured === null
						? t("settings.websearch.checking")
						: configured
							? t("settings.websearch.configured", { hint: keyHint ?? "" })
							: t("settings.websearch.notConfigured")}
				</span>
			</div>

			<div className="flex items-center gap-2">
				<input
					type="password"
					className="h-9 min-w-0 flex-1 rounded-lg bg-hover px-3 text-ui-13 text-ink outline-none placeholder:text-ink-faint"
					placeholder={t("settings.websearch.placeholder")}
					value={draft}
					onChange={(event) => setDraft(event.target.value)}
					aria-label={t("settings.websearch.placeholder")}
					autoComplete="off"
				/>
				<button
					type="button"
					className="h-9 shrink-0 rounded-lg bg-ink px-3 text-ui-12 text-on-ink transition-opacity disabled:opacity-30"
					disabled={!draft.trim() || busy}
					onClick={() => void save()}
				>
					{t("settings.websearch.save")}
				</button>
				{configured && (
					<button
						type="button"
						className="h-9 shrink-0 rounded-lg px-3 text-ui-12 text-err transition-colors hover:bg-hover"
						disabled={busy}
						onClick={() => void clear()}
					>
						{t("settings.websearch.clear")}
					</button>
				)}
			</div>

			<p className="text-ui-11 leading-relaxed text-ink-faint">{t("settings.websearch.hint")}</p>
		</div>
	);
}
