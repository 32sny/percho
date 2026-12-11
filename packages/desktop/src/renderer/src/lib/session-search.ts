import type { SessionMeta } from "@percho/shared";

/**
 * 会话搜索对话框的匹配逻辑（纯函数，便于单测）。
 *
 * 与侧栏内联搜索的区别：侧栏按分组逐个项目过滤，这里做**跨项目全局检索**并按相关度排序，
 * 适合「记得标题但忘了在哪个项目」的场景。
 */

export interface SessionSearchHit {
	session: SessionMeta;
	/** 相关度（越小越靠前） */
	rank: number;
}

const LIMIT = 50;

/**
 * @param titleOf 由调用方注入标题函数（含 untitled/daily 等 i18n 文案），本函数保持纯
 * @param hiddenProjects 已从侧栏移除的项目：搜索也不显示（与移除语义一致）
 */
export function searchSessions(
	sessions: readonly SessionMeta[],
	query: string,
	opts: { titleOf: (session: SessionMeta) => string; hiddenProjects?: readonly string[] },
): SessionSearchHit[] {
	const q = query.trim().toLowerCase();
	if (!q) return [];
	const hidden = new Set(opts.hiddenProjects ?? []);
	const hits: SessionSearchHit[] = [];

	for (const session of sessions) {
		if (session.cwd && hidden.has(session.cwd)) continue;
		const title = opts.titleOf(session).toLowerCase();
		const cwd = (session.cwd ?? "").toLowerCase();
		const id = session.sessionId.toLowerCase();

		// 相关度分档：标题前缀 > 标题包含 > 路径/会话 id 包含
		let rank: number;
		if (title.startsWith(q)) rank = 0;
		else if (title.includes(q)) rank = 1;
		else if (cwd.includes(q) || id.includes(q)) rank = 2;
		else continue;

		hits.push({ session, rank });
	}

	hits.sort((a, b) => {
		if (a.rank !== b.rank) return a.rank - b.rank;
		// 同档按最近活动倒序，便于「刚聊过」的排在前面
		return (b.session.modifiedAt ?? 0) - (a.session.modifiedAt ?? 0);
	});

	return hits.slice(0, LIMIT);
}

/** 键盘导航：把选中索引限制在结果范围内循环移动 */
export function moveSelection(current: number, delta: number, total: number): number {
	if (total <= 0) return 0;
	return (((current + delta) % total) + total) % total;
}
