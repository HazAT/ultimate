// What the plugin tells sessions: inputs that wake them, and a branch's notes, which don't. Each has a stable id, so one sent
// again is placed once.
import { type Ctx, obj, opt, type PiRoamPrincipal, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { mainOf } from "../shared/agents.ts";
import * as shared from "../shared/deliver.ts";
import { type BranchNews, NewsEntry, newsOf } from "./news.ts";
import { Notes } from "./own.ts";
import { branchesPlugin } from "./plugin.ts";

/** An input for `session`, in its main conversation or in `conversation`; `id` identifies it. */
export const Report = obj({ session: SessionId, conversation: opt(ConversationKey), id: str(), text: str() });
export type Report = Static<typeof Report>;

/** What each kind of report tells, by how its id starts (`starting.ts`, `store.ts`). */
const KINDS: Readonly<Record<string, BranchNews["kind"]>> = {
	start: "task",
	"start-failed": "not-started",
	landed: "landed",
	"not-landed": "not-landed",
	concluded: "concluded",
	stopped: "stopped",
	waited: "waited",
	again: "again",
	kept: "kept",
	note: "note",
};

/** What `report` tells. */
export const newsKindOf = ({ id }: Report): BranchNews["kind"] => KINDS[id.split(":")[0]!] ?? "message";

/** Sends `report`, drawn as a card, until its session has it; given up once that session is archived or deleted. */
export function deliver(report: Report, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const news = newsOf(newsKindOf(report), report.text);
	const from = { plugin: branchesPlugin.name, name: "Branches" };
	if (newsKindOf(report) === "note") return shared.deliver(report, from, ctx, leaveNote);
	return shared.deliver({ ...report, entry: { kind: NewsEntry.kind, data: news } }, from, ctx);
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
