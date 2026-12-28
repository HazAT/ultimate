// Who asked for what an agent is doing now, as `ultimate.crew` and those who ask it read it: the shared reading
// (`shared/asked.ts`) with the entries of the plugins crew knows. And whether another session's agent wrote here.
import { type Ctx, type PiRoamPrincipal, type SessionId, until, withTicks } from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { PassedEntry } from "../agent/contract.ts";
import { AnswerEntry, ASK, ClosedEntry } from "../ask/contract.ts";
import { NoteEntry } from "../branches/contract.server.ts";
import * as shared from "../shared/asked.ts";
import { ThreadNote, ThreadStart } from "../threads/contract.ts";
import { HeardEntry } from "./at.ts";
import { LinkLine } from "./linked.ts";

export type { Asker, Asking } from "../shared/asked.ts";

type Root = Ctx<PiRoamPrincipal>;
type Place = shared.Place;

/** How many entries one read answers. */
const PAGE = 100;

const KINDS: shared.Kinds = {
	answer: AnswerEntry.kind,
	ask: ASK,
	// That a question closed without an answer, a branch's or a thread's note, what another agent answered somebody, and that
	// a link was made or ended ask for nothing. A linked @ultimate's message is no such line: it is another agent's.
	quiet: [ClosedEntry.kind, NoteEntry.kind, ThreadNote.kind, HeardEntry.kind, LinkLine.kind],
	skipped: [ThreadStart.kind],
	reports: ["ultimate.ask", "ultimate.branches", "ultimate.crew", "ultimate.loader"],
	passed: PassedEntry.kind,
};

/** `shared.askerOf` with the entries crew knows. */
export const askerOf = (at: Place, task: number, asking: shared.Asking, root: Root) =>
	shared.askerOf(at, task, asking, KINDS, root);

/** `shared.answeredBy` with the entries crew knows. */
export const answeredBy = (at: Place, task: number, asking: shared.Asking, root: Root) =>
	shared.answeredBy(at, task, asking, KINDS, root);

/** `shared.inputOf` with the entries crew knows. */
export const inputOf = (entry: EntryRecord, asking: shared.Asking, root: Root) =>
	shared.inputOf(entry, asking, KINDS, root);

/** How many pages of a transcript are looked through for another session's message. */
const LOOKED = 20;

/** When the agent of `from` wrote to `at` last; 0 for never; `queued`: one that still waits there counts as now. */
async function lastWritten(from: SessionId, at: Place, queued: boolean, root: Root): Promise<number> {
	const feed = withTicks(await root.get(AgentConversation, at), "read")!;
	const isTheirs = (entry: Parameters<typeof inputAuthor>[0]) => {
		const author = inputAuthor(entry);
		return author?.kind === "agent" && author.session === from;
	};
	const view = (await until(feed.view, (now) => now !== null, root)) as ConversationView;
	const inbox = view.docs["pi.inbox"] as { items?: { entry?: { kind: string; data?: unknown } }[] } | undefined;
	if (queued && inbox?.items?.some(({ entry }) => isTheirs(entry))) return Date.now();
	let before: { maxEntry?: EntryRecord["id"] } = {};
	for (let pages = 0; pages < LOOKED; pages++) {
		const page = await feed.entries({ ...before, limit: PAGE }, root);
		const entries = page.items as EntryRecord[];
		const found = entries.findLast(isTheirs);
		if (found !== undefined) return found.model?.[0]?.timestamp ?? 0;
		const oldest = entries[0]?.id;
		if (!page.more || oldest === undefined) break;
		before = { maxEntry: (oldest - 1) as EntryRecord["id"] };
	}
	return 0;
}

/** Whether the agent of `from` wrote to `at`, as far back as is looked. */
export const hasWritten = async (from: SessionId, at: Place, root: Root) =>
	(await lastWritten(from, at, true, root)) > 0;

/** When `theirs` wrote the message that `mine` owes an answer; `undefined`: none came since `mine` wrote there last. */
export async function owed(mine: Place, theirs: Place, root: Root): Promise<number | undefined> {
	const came = await lastWritten(theirs.session, mine, false, root);
	return came > 0 && came > (await lastWritten(mine.session, theirs, true, root)) ? came : undefined;
}
