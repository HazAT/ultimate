// Who may do what, by Pi Roam's own rules, read as the server. A person writes to a session with Send on its agent
// thing and changes others' work there with Configure (Editor). An agent writes to its own session, and to another one
// only where Agent to agent lets it start.
import {
	type Ctx,
	callerKeyOf,
	type Host,
	idOf,
	isChordError,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { machineAnswer, machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import type { Actor, Automation, By } from "./contract.ts";

/** Someone a right is asked for: an `Actor` without the names. */
export type Party =
	| { readonly kind: "person"; readonly person: PersonId }
	/** `asker`: whose rights its run has; `null`: nobody's. `also`: the others whose word it goes by, who have to hold a right too. */
	| {
			readonly kind: "agent";
			readonly session: SessionId;
			readonly asker: PersonId | null;
			readonly also: readonly PersonId[];
	  };

const partyOf = (actor: Actor): Party =>
	actor.kind === "person"
		? actor
		: {
				kind: "agent",
				session: actor.session,
				asker: personOf(actor),
				also: (actor.also ?? []).map(({ person }) => person),
			};
/** Everybody whose right `party`, an agent, needs beside its own. */
const behind = ({ asker, also }: Extract<Party, { readonly kind: "agent" }>) =>
	asker === null ? also : [asker, ...also];

/** Whether `who` has `tick` on the agents of `session` now; nobody has any on an archived or removed one. */
async function holds(
	tick: "read" | "send" | "configure",
	who: Party,
	session: SessionId,
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const party = who.kind === "person" ? who : ({ kind: "agent", session: who.session } as const);
	const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf(party) });
	return access.answer.value?.ticks.includes(tick) === true;
}

const personAs = (person: PersonId): Party => ({ kind: "person", person });

/** Whether Agent to agent lets the agent of `from` start with `to` by its tool `verb`, asked as that agent. */
function mayStart(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	from: SessionId,
	to: SessionId,
	verb: "send" | "answer",
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	return host.root(
		async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: from, kind: MessagesKind.name, from: "" });
			const listed = await things.list.watch(ctx);
			await listed.stop();
			const nearest = listed.value.rows.findLast((row) => !row.hidden);
			const thing = nearest === undefined ? undefined : idOf(MessagesKind, nearest);
			if (thing === undefined) return false;
			const network = withTicks(await ctx.get(MessagesKind.contract, { workspace: from, thing }), "use");
			if (network === undefined || network.disabled.value.includes(verb)) return false;
			for (let cursor: string | undefined; ; ) {
				const page = await network.list(cursor === undefined ? {} : { cursor }, ctx);
				if (page.sessions.some((row) => row.may === "start" && row.session === to)) return true;
				if (page.next === undefined) return false;
				cursor = page.next;
			}
		},
		root,
		{ principal: { kind: "worker", session: from } },
	);
}

/** `answer`, and `false` for a refusal; every other failure says nothing about the right and is thrown. */
async function unlessRefused(answer: Promise<boolean>): Promise<boolean> {
	try {
		return await answer;
	} catch (error) {
		if (isChordError(error, "forbidden")) return false;
		throw error;
	}
}

/**
 * Whether `party` may write to `session` now. An agent asked by people needs the right of each of them there beside its
 * own: a schedule reaches no further than those who asked for it.
 */
export function mayWrite(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	party: Party,
	session: SessionId,
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	return unlessRefused(
		(async () => {
			if (party.kind === "person") return holds("send", party, session, root);
			for (const asker of behind(party)) if (!(await holds("send", personAs(asker), session, root))) return false;
			return party.session === session || mayStart(host, party.session, session, "send", root);
		})(),
	);
}

/** Whether `party` may know that `session` answered: as `mayWrite`, for reading. */
export function mayWatch(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	party: Party,
	session: SessionId,
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	return unlessRefused(
		(async () => {
			if (party.kind === "person") return holds("read", party, session, root);
			for (const asker of behind(party)) if (!(await holds("read", personAs(asker), session, root))) return false;
			return (await holds("read", party, session, root)) || mayStart(host, party.session, session, "answer", root);
		})(),
	);
}

/** Whether `party` passes `may`; for an agent, whether each person it acts for does too. */
function both(party: Party, may: (who: Party) => Promise<boolean>): Promise<boolean> {
	return unlessRefused(
		(async () => {
			if (party.kind === "agent") for (const asker of behind(party)) if (!(await may(personAs(asker)))) return false;
			return may(party);
		})(),
	);
}

/**
 * Whether `party` may change or stop `automation`: whoever set it last, its maker while they can still read the
 * session, and the session's Editors. An agent doesn't lend its own Editor's right to a Participant who asks.
 */
export const mayManage = (party: Party, { madeBy, setBy, session }: Automation, root: Ctx<PiRoamPrincipal>) =>
	both(
		party,
		async (who) =>
			isBy(setBy, who) ||
			(isBy(madeBy, who) && (await holds("read", who, session, root))) ||
			holds("configure", who, session, root),
	);

/** Whether `party` may see `automation`: whoever it runs for, and everyone who may read its session. */
export const maySee = (party: Party, { setBy, session }: Automation, root: Ctx<PiRoamPrincipal>) =>
	both(party, async (who) => isBy(setBy, who) || holds("read", who, session, root));

/** Whether `party` may read what `automation` found, and its script: only who may read its session now, whoever set it. */
export const mayRead = (party: Party, { session }: Automation, root: Ctx<PiRoamPrincipal>) =>
	both(party, (who) => holds("read", who, session, root));

/** Whether `by` still holds the right its automation runs on; a plugin acting for nobody is trusted server code. */
export async function stillMay(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	by: By,
	session: SessionId,
	watched: SessionId | null,
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const actor = by.kind === "plugin" ? by.for : by;
	if (actor === null) return true;
	const party = partyOf(actor);
	return (
		(await mayWrite(host, party, session, root)) && (watched === null || (await mayWatch(host, party, watched, root)))
	);
}

/**
 * Whether an automation of `by` for `session` may run its script on This device now: whoever set it has an agent there
 * that runs commands on it, the agent that set it or, for a person, the session's. An agent nobody asked never may.
 */
export async function mayLook(by: By, session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	if (by.kind === "plugin" || (by.kind === "agent" && by.asker === null)) return false;
	const agent = { kind: "agent", session: by.kind === "agent" ? by.session : session } as const;
	const device = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value;
	return unlessRefused(
		(async () => {
			const answer = await machineAnswer(await root.get(Things, {}), agent.session, device, agent, root);
			return machineAvailable(agent, answer);
		})(),
	);
}

/** Everybody whose right an automation of `by` needs, the person it runs for first if there is one. */
export function peopleOf(by: By): PersonId[] {
	const actor = by.kind === "plugin" ? by.for : by;
	if (actor === null) return [];
	if (actor.kind === "person") return [actor.person];
	return [...(actor.asker === null ? [] : [actor.asker]), ...(actor.also ?? [])].map(({ person }) => person);
}

/** The person an automation of `by` runs for. */
export function personOf(by: By): PersonId | null {
	const actor = by.kind === "plugin" ? by.for : by;
	return (actor?.kind === "person" ? actor.person : actor?.asker?.person) ?? null;
}

/**
 * Whether `by` is `party`: the agent, or the person, also through an agent they asked. Of the others an agent went by, only
 * one who stood alone behind it: they limit what it does, and own nothing of what somebody else asked for.
 */
export function isBy(by: By, party: Party): boolean {
	const actor = by.kind === "plugin" ? by.for : by;
	if (actor === null) return false;
	if (party.kind === "agent") return actor.kind === "agent" && actor.session === party.session;
	const [one, another] = peopleOf(by);
	return (personOf(by) ?? (another === undefined ? one : undefined)) === party.person;
}
