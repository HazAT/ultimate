// What the global @ultimate may do in a run, decided on the server by what that run answers: nothing for somebody who is no
// owner, nor for an agent that such a person may speak through; what needs the owner's yes only on a message or an answer they
// typed themselves; and other sessions on an owner's word, their schedule, to follow up what it wrote there before, or to
// answer an agent that wrote to it. A project's @ultimate it may write to in any run, as its advice.
import {
	type Ctx,
	isChordError,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { RolePersons, type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { GlobalNow, type GlobalUltimate, isStanding } from "../agent/contract.server.ts";
import { mainOf } from "../shared/agents.ts";
import { reads } from "../shared/closed.ts";
import { type Asking, hasWritten } from "./asker.ts";
import type { Needs, Right } from "./own.ts";
import { isOwner, ownersBehind } from "./owners.ts";
import { strangerBehind } from "./strangers.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long `ultimate.agent` may take to say which session is the global one, in ms, while it doesn't run. */
const READY = { readyTimeout: 2_000 };

/** The global @ultimate, if `session` is it. */
export async function globalAt(
	session: SessionId,
	host: ServerRuntime["host"],
	root: Root,
): Promise<GlobalUltimate | undefined> {
	try {
		const now = await (await root.get(GlobalNow, {}, READY)).read({}, root);
		return now?.session === session ? now : undefined;
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		// Nobody can say. Only a session with the power over all of this Pi could be it.
		if (await isAdmin(session, host, root)) throw error;
		return undefined;
	}
}

/**
 * Whether `session` is a side chat of the global @ultimate: another session right below the Pi, where that one stands, that
 * owners alone may read, as only owners are told of it.
 */
export async function isBesideGlobal(session: SessionId, root: Root): Promise<boolean> {
	const global = await (await root.get(GlobalNow, {}, READY)).read({}, root);
	if (global === null || global.session === session) return false;
	const pi = await (await root.get(Things, {})).pi({}, root);
	const [here, there] = await Promise.all([parentOf(session, root), parentOf(global.session, root)]);
	// Both right below the Pi: a global one moved into a project has no side chats there.
	if (here !== pi || there !== pi) return false;
	return ownersAlone(session, root);
}

/** Whether nobody but owners of this Pi may read `session` now. */
export async function ownersAlone(session: SessionId, root: Root): Promise<boolean> {
	for (const person of (await root.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value)
		if ((await reads(person, session, root)) && !(await isOwner(person, root))) return false;
	return true;
}

/** Where `session` stands; none for one that is archived or gone. */
async function parentOf(session: SessionId, root: Root) {
	const info = await until((await root.get(Workspace, { workspace: session })).info, () => true, root);
	return info.present ? info.parent : undefined;
}

/** Whether `session`'s agents are Admin of all of this Pi. */
const isAdmin = (session: SessionId, host: ServerRuntime["host"], root: Root) =>
	host.root(
		async (as) => {
			try {
				return withTicks(await as.get(Workspace, { workspace: PI_WORKSPACE }), "share") !== undefined;
			} catch (error) {
				if (isChordError(error, "forbidden")) return false;
				throw error;
			}
		},
		root,
		{ principal: { kind: "worker", session } },
	);

const ASKING: Asking = {
	working: true,
	unseen: "crew: this call was not found in its conversation, so nobody can say whose wish it is; try it again",
	refused: (why) => new Error(why),
};

/** Why the global @ultimate `global` may not make call `task`, which needs `needs` and turns to `others`; empty: it may. */
export async function globalRefusal(
	{ session, maker }: GlobalUltimate,
	conversation: ConversationKey,
	task: number,
	needs: Needs,
	others: readonly { readonly session: SessionId; readonly right: Right }[],
	runtime: ServerRuntime,
	root: Root,
): Promise<string> {
	const { host } = runtime;
	const owners = await ownersBehind({ session, conversation }, task, ASKING, root);
	if (typeof owners === "string") return `crew: ${owners}`;
	const { people, typed } = owners;
	const from = await strangerBehind({ session, conversation }, owners, host, root);
	if (from !== undefined)
		return `crew: this run answers ${from === session ? "a helper of yours, a to-do or a question" : `the agent of session ${from}`}, and somebody who is no owner of this Pi may write there, had a hand in it, or can't be ruled out. So no tool runs in it. Read it and tell the owner here what it says and that it comes from there; what they want done with it they say in a message of their own`;
	if (needs === "yes") {
		// Whoever made it, or any owner once that person is none.
		const theirs = (await isOwner(maker, root)) ? typed.has(maker) : typed.size > 0;
		if (!theirs)
			return "crew: this needs the owner's yes: a message here or an answer to your question by the owner who made you. Ask them, and don't do it another way";
	}
	if (needs === "asked" && typed.size === 0)
		return "crew: only an owner's message sets up a schedule. Tell them what you would set up";
	if (people.size > 0) return "";
	const own = await mainOf(session, root);
	for (const { session: other, right } of others) {
		if (other === session) continue;
		// A project's @ultimate, one it just set up too, takes its advice in any run: it is never a person's word there.
		if (right === "send" && (await isStanding(other, runtime, root))) continue;
		// Whose agent wrote here may be answered: who could speak through it was looked at above.
		if (right === "send" && own !== undefined && (await hasWritten(other, { session, conversation: own }, root)))
			continue;
		// biome-ignore lint/plugin/empty-fallback: fails closed: a session whose agent can't be read is one nobody wrote from, and the run is refused.
		const main = await mainOf(other, root).catch(() => undefined);
		if (
			right === "stop" ||
			main === undefined ||
			!(await hasWritten(session, { session: other, conversation: main }, root))
		)
			return `crew: no owner asked for this run, so it only follows up what you started or answers who wrote to you, and session ${other} is neither. Tell the owner what you wanted to do there`;
	}
	return "";
}
