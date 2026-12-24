import type { UiError } from "@percho/shared";
import { type MessageKey, useT } from "../../i18n";
import { ErrorCard } from "../chat/ErrorCard";
import { RefreshIcon } from "../icons";

/** 发送错误留在输入区，恢复动作仍由发送来源负责。 */
export function SendErrorBar({ error, onRetry }: { error: UiError; onRetry: () => void }) {
	const t = useT();
	return (
		<div className="mb-1.5" role="alert">
			<ErrorCard
				title={t(error.titleKey as MessageKey, error.titleParams)}
				severity={error.severity}
				detail={error.detail}
				hint={error.hintKey ? t(error.hintKey as MessageKey) : undefined}
			/>
			{error.actions.includes("retry") && (
				<button type="button" className="error-note-act" onClick={onRetry}>
					<RefreshIcon />
					{t("error.action.retry")}
				</button>
			)}
		</div>
	);
}
