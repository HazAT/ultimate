// What the plugin tells sessions: inputs that wake them, and a branch's notes, which don't. Each has a stable id, so one sent
// again is placed once.
import { type Ctx, obj, opt, type PiRoamPrincipal, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { mainOf } from "../shared/agents.ts";
import * as shared from "../shared/deliver.ts";
import { BACKGROUND_NOTE, isAside, NewsEntry, newsKindOf, newsOf } from "./news.ts";
import { Notes } from "./own.ts";
import { branchesPlugin } from "./plugin.ts";

/** An input for `session`, in its main conversation or in `conversation`; `id` identifies it. */
export const Report = obj({ session: SessionId, conversation: opt(ConversationKey), id: str(), text: str() });
export type Report = Static<typeof Report>;

/** Sends `report`, drawn as a card, until its session has it; given up once that session is archived or deleted. */
export function deliver(report: Report, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const kind = newsKindOf(report);
	const from = { plugin: branchesPlugin.name, name: "Branches" };
	if (kind === "note" || isAside(report) || report.id.startsWith(BACKGROUND_NOTE))
		return shared.deliver(report, from, ctx, leaveNote);
	return shared.deliver({ ...report, entry: { kind: NewsEntry.kind, data: newsOf(kind, report.text) } }, from, ctx);
}

/** Leaves the note `report` in its session, as its conversation's worker can: without a run. */
async function leaveNote({ session, conversation, id, text }: shared.Report, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const at = conversation ?? (await mainOf(session, ctx));
	if (at === undefined) throw new Error(`session ${session} has no main conversation`);
	await (await ctx.get(Notes, { session })).leave({ conversation: at, id, text }, ctx);
}

/** What went wrong, in words. */
export function wordsOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
