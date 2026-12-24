import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AssistantMessage, Context } from "@earendil-works/pi-ai";
import { emptyTranscript, reduceEvent, type SessionEvent } from "@percho/shared";
import { expect, test } from "vitest";
import { lastUser, textReply, workflow } from "./helpers/subagent-workflow";

function isSummary(context: Context): boolean {
	return JSON.stringify(context.messages[0]).includes("context summarization assistant");
}

function armCompaction(): AssistantMessage {
	const message = textReply("The next request can compact this history.");
	return { ...message, usage: { ...message.usage, input: 110_000, totalTokens: 110_001 } };
}

async function enableCompaction(app: Awaited<ReturnType<typeof workflow>>) {
	const path = join(app.agentDir, "settings.json");
	const settings = JSON.parse(await readFile(path, "utf8"));
	await writeFile(
		path,
		JSON.stringify({
			...settings,
			compaction: { enabled: true, keepRecentTokens: 50, reserveTokens: 1_000 },
		}),
	);
}

async function seed(app: Awaited<ReturnType<typeof workflow>>, id: string) {
	for (let index = 0; index < 3; index++)
		await app.run(id, `HISTORY_SEED_${index} ${"old context ".repeat(80)}`);
}


test("a failed threshold summary reports the failure without freezing the accepted request", async () => {
	const app = await workflow((context) => {
		if (isSummary(context))
			return { ...textReply(""), stopReason: "error", errorMessage: "401 Unauthorized" };
		return lastUser(context).includes("ARM_NEXT_REQUEST") ? armCompaction() : textReply("Normal response.");
	});
	const events: SessionEvent[] = [];
	const unsubscribe = app.backend.onEvent((_id, event) => events.push(event));
	try {
		await enableCompaction(app);
		const parent = await app.create();
		await seed(app, parent.sessionId);
		await app.run(parent.sessionId, "ARM_NEXT_REQUEST");
		const baseline = await app.run(parent.sessionId, "ACCEPTED_INPUT_AFTER_SUMMARY_FAILURE");
		expect(baseline.transcript).toMatchObject({
			phase: "idle",
			agentActive: false,
			compactionPause: null,
			pendingMessages: [],
		});
		expect(events.some((event) => event.type === "compaction_pause")).toBe(false);
		expect(
			app.requests.filter(
				(context) =>
					!isSummary(context) &&
					JSON.stringify(context.messages).includes("ACCEPTED_INPUT_AFTER_SUMMARY_FAILURE"),
			),
		).toHaveLength(1);
		const replayed = events.reduce(reduceEvent, emptyTranscript());
		expect(replayed.messages).toContainEqual(
			expect.objectContaining({
				kind: "system",
				compact: expect.objectContaining({
					status: "error",
					errorMessage: expect.stringContaining("401 Unauthorized"),
				}),
			}),
		);
		expect((await readFile(parent.sessionFile as string, "utf8")).split('"type":"compaction"')).toHaveLength(
			1,
		);
	} finally {
		unsubscribe();
		await app.close();
	}
}, 30_000);
