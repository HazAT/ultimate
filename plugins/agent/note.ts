// The note an agent gets as a run of its starts. A system prompt section that changes makes many providers read the whole
// conversation anew, so what changes often is told in the conversation instead: as an entry that changes only how the
// model reads the run's first input, which nothing has read yet. All before it stays as it is, and so does its cache.
import { type Context, reportError } from "@earendil-works/pi-roam/v1";
import {
	AssistantEntry,
	type ContextView,
	type Conversation,
	type DocumentReader,
	type EntryRecord,
	LiveDoc,
} from "@earendil-works/pi-roam/v1/worker";
import { type Note, NoteEntry } from "./contract.ts";

/** The memory index as the model knows it, by slug. */
type Index = ReadonlyMap<string, string>;

/** The lines of a memory section's `text`, each an `indexLine`. */
export function indexIn(text: string): Map<string, string> {
	const lines = new Map<string, string>();
	for (const line of text.split("\n")) {
		const [, slug] = /^- ([a-z0-9-]+) \[/.exec(line) ?? [];
		if (slug !== undefined) lines.set(slug, line.slice(2));
	}
	return lines;
}

/** What the model knows: the section's `index` with the changes it was told since, and the state it was told last. */
function toldIn(view: ContextView, index: Index): { readonly index: Map<string, string>; readonly now: string } {
	const known = new Map(index);
	let now = "";
	for (const entry of view.entries) {
		if (!NoteEntry.is(entry)) continue;
		const note = entry.data as Note;
		for (const [slug, line] of indexIn(note.changed.map((each) => `- ${each}`).join("\n"))) known.set(slug, line);
		for (const slug of note.gone) known.delete(slug);
		now = note.now || now;
	}
	return { index: known, now };
}

/** The input the run under way starts with, while no request of the run was answered and it has no note. */
async function startOf(
	{ entries }: ContextView,
	{ id }: Conversation,
	read: DocumentReader,
	context: Context,
): Promise<EntryRecord | undefined> {
	const first = (await read.snapshot(LiveDoc, id, context))?.run?.first;
	if (first === undefined) return undefined;
	const run = entries.filter((entry) => entry.id >= first && entry.head === undefined);
	if (run.some((entry) => AssistantEntry.is(entry) || NoteEntry.is(entry))) return undefined;
	return run.find(({ model }) => model?.[0]?.role === "user");
}

/**
 * Tells `conversation`, where a run starts, what changed since it was told: of the memory, whose section says `shown`
 * and whose index is `index` now, and of the state `now` answers (for @ultimate).
 */
export async function placeNote(
	conversation: Conversation,
	view: ContextView,
	{ shown, index, now }: { readonly shown: Index; readonly index: Index; readonly now?: () => Promise<string> },
	read: DocumentReader,
	context: Context,
): Promise<void> {
	const start = await startOf(view, conversation, read, context);
	if (start?.model === undefined) return;
	const known = toldIn(view, shown);
	const state = await now?.().catch((error) => {
		context.abortSignal?.throwIfAborted();
		reportError("agent: how things stand; not told in this run", error, context);
		return undefined;
	});
	const note: Note = {
		now: state === undefined || state === known.now ? "" : state,
		changed: [...index].filter(([slug, line]) => known.index.get(slug) !== line).map(([, line]) => line),
		gone: [...known.index.keys()].filter((slug) => !index.has(slug)),
	};
	if (note.now === "" && note.changed.length === 0 && note.gone.length === 0) return;
	const { timestamp } = start.model[0]!;
	const told = { role: "user" as const, content: noteText(note), timestamp };
	const messages = [told, ...start.model];
	const edits = [{ target: start.id, action: "replace" as const, messages }];
	// An entry without `model` that has edits breaks Pi Roam's feed: it sends the page `model: undefined`.
	await conversation.commit(
		(tx) => tx.appendEntry(NoteEntry, conversation.id, { data: note, model: [], edits }),
		context,
	);
}

/** What the model reads (English: prompts are never translated). */
function noteText({ now, changed, gone }: Note): string {
	const memory = [
		...changed.map((line) => `- ${line}`),
		...(gone.length === 0 ? [] : [`Deleted: ${gone.join(", ")}`]),
	].join("\n");
	return [
		...(now === "" ? [] : [`<now>\n${now}\n</now>`]),
		...(memory === "" ? [] : [`<project_memory_changes>\n${memory}\n</project_memory_changes>`]),
	].join("\n");
}
