// Which owners of this Pi stand behind a run of the global Ultimate, read by the server from what Pi Roam recorded.
import { type Ctx, callerKeyOf, type PersonId, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { drawnInput, inputAuthor, inputChat } from "@earendil-works/pi-roam/v1/harness";
import { OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import { type ChatData, ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { PassedEntry } from "../agent/contract.ts";
import { Fired, type FiredData } from "../automations/contract.ts";
import { passedOf } from "../shared/asked.ts";
import { type Asking, answeredBy, askerOf, inputOf } from "./asker.ts";

type Root = Ctx<PiRoamPrincipal>;

export const isOwner = async (person: PersonId, root: Root) =>
	(await root.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person }) })).owner.value;

/** Whether owners alone said the `count` chat messages last written before those of `entries` at `at`, newest first. */
async function ownersSaid(entries: readonly EntryRecord[], at: number, count: number, root: Root): Promise<boolean> {
	const said = entries.slice(at + 1).filter(({ kind }) => kind === ChatEntry.kind);
	// Some are further back than this run answers: nobody looked at who wrote those.
	if (said.length < count) return false;
	for (const { data } of said.slice(0, count))
		if (!(await isOwner((data as ChatData).author.person, root))) return false;
	return true;
}

const NO_OWNER =
	"somebody who is no owner of this Pi wrote what this run answers, so no tool runs in it. Tell them that you work for the owners only";

const CHAT =
	"the message this run answers brought along what people here said to each other, and not only owners of this Pi, as far as can be told. So no tool runs in it. Tell the owner that, and to send you what they want once more";

/** The owners a run answers, and those among them who typed it themselves; a report beside that takes nothing from it. */
export type Owners = {
	readonly people: ReadonlySet<PersonId>;
	readonly typed: ReadonlySet<PersonId>;
	/** What stands among it by no person: other agents' messages, reports, and entries that are no input. */
	readonly others: readonly EntryRecord[];
	/** The run's first entry. */
	readonly first: EntryRecord["id"];
};

/** The owners behind the run of tool call `task`; the refusal's words where somebody else, or nobody, is. */
export async function ownersBehind(
	mine: Parameters<typeof answeredBy>[0],
	task: number,
	asking: Asking,
	root: Root,
): Promise<Owners | string> {
	const people = new Set<PersonId>();
	const typed = new Set<PersonId>();
	const others: EntryRecord[] = [];
	const { entries, first } = await answeredBy(mine, task, asking, root);
	for (const [at, entry] of entries.entries()) {
		const author = inputAuthor(entry);
		// What people here said to each other, brought along by this message.
		const chat = inputChat(entry);
		if (chat !== undefined && !(await ownersSaid(entries, at, chat.messages, root))) return CHAT;
		let person = author?.kind === "person" ? author.person : undefined;
		// The others on whose right an automation runs.
		let also: readonly PersonId[] = [];
		let isTyped = chat !== undefined;
		if (entry.kind === Fired.kind) {
			const fired = drawnInput(entry)?.data as FiredData | undefined;
			// The compaction nudge by itself: nobody's word, as a report is, and as little as that may do.
			if (fired?.bySelf === true && !fired.person) {
				others.push(entry);
				continue;
			}
			if (!fired?.person) return "nobody's word stands behind this schedule, so nothing is done on it. Say so";
			person = fired.person;
			also = fired.also ?? [];
		} else if (entry.kind === PassedEntry.kind) {
			// Their own words, but not typed here: what needs that stays theirs to say here. Too old, or their right here
			// gone: another agent's message.
			person = (await passedOf(entry, root))?.person;
		} else if (chat === undefined) {
			// biome-ignore lint/plugin/empty-fallback: fails closed: an input that can't be read is nobody's word, and gives no rights.
			const said = await inputOf(entry, asking, root).catch(() => undefined);
			root.abortSignal?.throwIfAborted();
			if (said !== undefined) {
				person = said.person;
				isTyped = true;
			}
		}
		if (person === undefined) {
			others.push(entry);
			continue;
		}
		for (const each of [person, ...also]) if (!(await isOwner(each, root))) return NO_OWNER;
		// What a stopped or failed run left behind is read again, but nobody asks for it any more.
		if (entry.id < first) continue;
		for (const each of [person, ...also]) people.add(each);
		if (isTyped) typed.add(person);
	}
	return { people, typed, others, first };
}

/** The one owner whose own words the run of call `task` answers, with nobody else's among them but what `asking` passes over. */
export async function ownerAsking(
	mine: Parameters<typeof answeredBy>[0],
	task: number,
	asking: Asking,
	root: Root,
): Promise<PersonId> {
	const { person } = await askerOf(mine, task, asking, root);
	if (!(await isOwner(person, root))) throw asking.refused("whoever wrote what this run answers is none");
	// Not what a run left behind that failed or was stopped.
	const owners = await ownersBehind(mine, task, asking, root);
	if (typeof owners === "string" || !owners.typed.has(person))
		throw asking.refused("this run answers no message of theirs; one before it was stopped or failed");
	return person;
}
