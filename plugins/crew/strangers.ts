// Whether somebody who is no owner of this Pi may have had a hand in what another agent tells the global @ultimate, by what
// Pi Roam recorded: who may write where that agent works, who wrote there, and whom that agent heard from in turn. Read
// anew at each call, so a role counts as it is then; what somebody wrote stays written after their role is gone.
import {
	AllPeople,
	ArchivedPlace,
	type Ctx,
	callerKeyOf,
	isChordError,
	type PersonId,
	type PiRoamPrincipal,
	type RequestId,
	type SessionId,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { People, RequestOutcomeOf, type ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import { BranchStarter } from "../branches/contract.server.ts";
import { mainOf } from "../shared/agents.ts";
import { type Hands, HandsIn, handsOf } from "./hands.ts";
import { isOwner, type Owners } from "./owners.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];

/** How long `ultimate.branches` may take to say who started a branch, in ms, while it doesn't run. */
const READY = { readyTimeout: 2_000 };

/** Somebody, and nobody can say who. */
const UNKNOWN = "unknown";

/** Everybody there is on this Pi who is no owner, also without a role now. */
async function strangersOn(host: Host, root: Root): Promise<{ strangers: PersonId[]; owner: PiRoamPrincipal }> {
	const { person, name } = await (await root.get(People, {})).owner({}, root);
	const owner = { kind: "person", person, name } as const;
	// Pi Roam shows the list to owners alone; the machine's stays one.
	const all = await host.root(
		async (as) => {
			const listed = await (await as.get(AllPeople, {})).list.watch(as);
			await listed.stop();
			return listed.value.rows;
		},
		root,
		{ principal: owner },
	);
	return { strangers: all.filter((each) => !each.owner).map((each) => each.person), owner };
}

/** Where archived `session` would come back; `undefined`: nowhere, as its place is archived too. */
const placeOf = (
	session: SessionId,
	owner: PiRoamPrincipal,
	host: Host,
	root: Root,
): Promise<WorkspaceId | undefined> =>
	host.root(
		async (as) => {
			try {
				return (
					(await until((await as.get(ArchivedPlace, { workspace: session })).parent, () => true, as)) || undefined
				);
			} catch (error) {
				if (isChordError(error, "forbidden")) return undefined;
				throw error;
			}
		},
		root,
		{ principal: owner },
	);

/**
 * The session of the first agent behind a run of `mine`, the global one, that somebody who is no owner could have speak for
 * them; its own for such a person's own hand, and for a helper's; `undefined`: none, as always where this Pi has only owners.
 */
export async function strangerBehind(
	mine: { readonly session: SessionId; readonly conversation: ConversationKey },
	{ others, first }: Pick<Owners, "others" | "first">,
	host: Host,
	root: Root,
): Promise<SessionId | undefined> {
	const { strangers, owner } = await strangersOn(host, root);
	if (strangers.length === 0) return undefined;
	const owners = new Map<PersonId, boolean>();
	const isOwners = async (person: PersonId) => {
		// One removed from this Pi is on no list any more.
		if (!owners.has(person)) owners.set(person, await isOwner(person, root));
		return owners.get(person) === true;
	};
	/** Whether owners alone typed what is in `hands`. */
	const areOwners = async ({ people, requests, isUnclear }: Hands) => {
		if (isUnclear) return false;
		const all = [...people];
		for (const request of requests) {
			const by = await settledBy(request, root);
			if (by === UNKNOWN) return false;
			all.push(...by);
		}
		for (const person of all) if (!(await isOwners(person))) return false;
		return true;
	};
	const maySend = async (person: PersonId, session: SessionId) => {
		const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
		return access.answer.value?.ticks.includes("send") === true;
	};
	/** Whether `person` is a Participant or more at `place`, as whoever may write in its sessions. */
	const takesPart = async (person: PersonId, place: WorkspaceId) => {
		const at = { workspace: place, thing: place, callerKey: callerKeyOf({ kind: "person", person }) };
		return (await (await root.get(Things, {})).answerOf(at, root))?.ticks.includes("request") === true;
	};
	/** Whether a stranger may write to `session`, or to those beside it where it is archived. */
	const isOpen = async (session: SessionId, archived: boolean) => {
		const place = archived ? await placeOf(session, owner, host, root) : undefined;
		if (archived && place === undefined) return true;
		for (const person of strangers)
			if (await (place === undefined ? maySend(person, session) : takesPart(person, place))) return true;
		return false;
	};
	const read = async (session: SessionId, only?: { of: ConversationKey[]; reader: ConversationKey; since: number }) =>
		(await root.get(HandsIn, { session })).read(only === undefined ? {} : { only }, root);

	// What people here said to each other is looked at with the message that brought it along.
	const here = handsOf(others.filter(({ kind }) => kind !== ChatEntry.kind));
	if (!(await areOwners(here))) return mine.session;
	const only = { of: here.conversations, reader: mine.conversation, since: Number(first) };
	const main = await mainOf(mine.session, root);
	const helpers = await read(mine.session, { ...only, of: only.of.filter((each) => each !== main) });
	if (!(await areOwners(helpers))) return mine.session;

	for (const from of new Set([...here.sessions, ...helpers.sessions])) {
		// The global one writes to others with a tool, and has none in a run that answers a stranger.
		const seen = new Set<SessionId>([mine.session]);
		const left = [from];
		for (let session = left.pop(); session !== undefined; session = left.pop()) {
			if (seen.has(session)) continue;
			seen.add(session);
			const [found] = await (await root.get(Things, {})).archivedOf({ workspaces: [session] }, root);
			if (found === undefined || (found.archived && session === from)) return from;
			if (await isOpen(session, found.archived)) return from;
			// Nobody can read what was said there, nor who was let into that session alone.
			if (found.archived) continue;
			const hands = await read(session);
			if (!(await areOwners(hands))) return from;
			left.push(...hands.sessions);
			if (!hands.isBranch) continue;
			const starter = await (await root.get(BranchStarter, { session }, READY)).read({}, root);
			if (starter === null) return from;
			left.push(starter);
		}
	}
	return undefined;
}

/** Who settled `request` of Pi Roam's; a person removed from this Pi is taken out of its record. */
async function settledBy(request: RequestId, root: Root): Promise<readonly PersonId[] | typeof UNKNOWN> {
	const outcome = (await root.get(RequestOutcomeOf, { request })).outcome.value;
	if (outcome.kind === "declined") return [outcome.by];
	const answers = "answers" in outcome ? outcome.answers.map(({ person }) => person) : [];
	return outcome.kind === "gone" || (outcome.kind === "resolved" && answers.length === 0) ? UNKNOWN : answers;
}
