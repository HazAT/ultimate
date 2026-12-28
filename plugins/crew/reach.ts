// Sessions of other projects, on the server: an agent of a project with @ultimate reads, messages or stops one only for
// the person whose message its run answers, and only where that person could do it themselves at that moment. The global
// @ultimate has a rule of its own (`global.ts`).
import {
	type Ctx,
	callerKeyOf,
	type FacetHost,
	forbidden,
	isChordError,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	type ThingId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { StandingKind } from "../agent/contract.ts";
import { Automations } from "../automations/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { mainOf } from "../shared/agents.ts";
import { type Asking, askerOf, owed } from "./asker.ts";
import { globalAt, globalRefusal } from "./global.ts";
import { WRITE_LINKED } from "./linked.ts";
import { isLinked } from "./links.ts";
import { Reach, type Right, type Target } from "./own.ts";

type Root = Ctx<PiRoamPrincipal>;

/** An archived session counts as in no project. Said whichever session it is, so it tells nothing about that one. */
const FINISHED =
	"What was said in a finished branch of this project, @ultimate reads with ultimate__branches__repository__chat";

/** When an agent here may reach another project's session at all, and what to do instead; the end of each refusal. */
const ALLOWED =
	"An agent here may read, write to or stop another project's session only (1) in a run that answers the message of one person alone, and only as far as that person may do it there themselves, or (2) to write back to that session once, after its agent wrote here and before you wrote there again. " +
	"Don't try again with other words: tell the people here plainly what you wanted done there and why, so that whoever may do it there asks for it in their next message; @ultimate can pass their words on with ultimate__crew__tools__pass_on in the run that answers them, to that project's @ultimate or to Ultimate above all projects, and any other session asks @ultimate for that. " +
	`${FINISHED}.`;

const ASKING: Asking = {
	working: true,
	passed: true,
	unseen: "nobody's message was found that this call answers",
	refused: (why) =>
		forbidden(`crew: that session is in another project, and this call may not reach it: ${why}. ${ALLOWED}`),
};

/** How long an answer under way keeps a second one to the same message out, in ms: by then the first is written there. */
const ANSWERING = 60_000;

export function serveReach(host: FacetHost<PiRoamPrincipal>): void {
	/** The answers under way, by the message each answers. */
	const answering = new Map<string, { readonly task: number; readonly since: number }>();
	/** Whether call `task` may answer the last message `to` sent here, which takes nobody's right: Pi Roam grants it too. */
	const mayAnswer = async (
		mine: { readonly session: SessionId; readonly conversation: ConversationKey },
		task: number,
		to: SessionId,
		root: Root,
	): Promise<boolean> => {
		if (!(await isLive(to, root))) return false;
		const conversation = await mainOf(to, root);
		if (conversation === undefined) return false;
		const message = await owed(mine, { session: to, conversation }, root);
		if (message === undefined) return false;
		const now = Date.now();
		for (const [key, { since }] of answering) if (now - since > ANSWERING) answering.delete(key);
		const key = `${mine.session}:${to}:${message}`;
		if ((answering.get(key)?.task ?? task) !== task) return false;
		answering.set(key, { task, since: now });
		return true;
	};

	host.serve(
		Reach,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const asServer = <T>(ctx: Root, act: (root: Root) => Promise<T>) => runtime.value.host.root(act, ctx);
			/** Those of `all` outside this session's project; none where that has no @ultimate: Pi Roam's rule is the only one. */
			const elsewhere = async <T extends { readonly session: SessionId }>(all: readonly T[], root: Root) => {
				const { ultimate } = await placeOf(session, root);
				const found: T[] = [];
				if (ultimate === undefined) return found;
				for (const each of all)
					if (each.session !== session && (await placeOf(each.session, root)).ultimate !== ultimate)
						found.push(each);
				return found;
			};
			return {
				isGlobal: (_args, ctx) =>
					asServer(ctx, async (root) => (await globalAt(session, runtime.value.host, root)) !== undefined),
				refusal: ({ conversation, task, needs, targets }, ctx) =>
					asServer(ctx, async (root) => {
						const mine = { session, conversation };
						const all = (await Promise.all(targets.map((target) => sessionsOf(target, root)))).flat();
						const global = await globalAt(session, runtime.value.host, root);
						if (global !== undefined)
							return globalRefusal(global, conversation, task, needs, all, runtime.value.host, root);
						const others = await elsewhere(all, root);
						if (others.length === 0) return "";
						const why = await refusalOf(mine, task, others, root);
						const [one] = targets;
						if (why === "" || one === undefined || !("session" in one) || one.right !== "send") return why;
						// Its answers go the way that counts them and names the project.
						if (await isLinked(session, one.session, root))
							return `crew: an owner linked this project with that @ultimate's: write to it with ${WRITE_LINKED}, not here.`;
						return (await mayAnswer(mine, task, one.session, root)) ? "" : why;
					}),
				known: ({ conversation, task, sessions }, ctx) =>
					asServer(ctx, async (root) => {
						const others = await elsewhere(
							sessions.map((each) => ({ session: each })),
							root,
						);
						const foreign = new Set(others.map((other) => other.session));
						const { ultimate } = await placeOf(session, root);
						if (ultimate === undefined) {
							// Whoever reads the global one is an owner, who may open them all.
							const isGlobal = (await globalAt(session, runtime.value.host, root)) !== undefined;
							const all: { session: SessionId; named: boolean; project: string }[] = [];
							for (const each of sessions) {
								const project = isGlobal ? (await placeOf(each, root)).project : "";
								all.push({ session: each, named: true, project });
							}
							return all;
						}
						const who = await personOf({ session, conversation }, task, root);
						const known: { session: SessionId; named: boolean; project: string }[] = [];
						for (const each of sessions) {
							const opens = typeof who === "object" && (await holds(who.person, "read", each, root));
							const named = opens || typeof who === "string";
							if (!foreign.has(each)) known.push({ session: each, named, project: "" });
							else if (opens) known.push({ session: each, named, project: (await placeOf(each, root)).project });
						}
						return known;
					}),
			};
		},
		{ admit: ownWorker },
	);
}

/** Who asked for call `task`; the refusal's words where nobody or several people did. */
function personOf(
	mine: { readonly session: SessionId; readonly conversation: ConversationKey },
	task: number,
	root: Root,
): Promise<{ readonly person: PersonId } | string> {
	return askerOf(mine, task, ASKING, root).catch((error) => {
		if (isChordError(error, "forbidden")) return error.message;
		throw error;
	});
}

/** Why the person who asked for call `task` can't have all of `others` done; empty when they can. */
async function refusalOf(
	mine: { readonly session: SessionId; readonly conversation: ConversationKey },
	task: number,
	others: readonly { readonly session: SessionId; readonly right: Right }[],
	root: Root,
): Promise<string> {
	const person = await personOf(mine, task, root);
	if (typeof person === "string") return person;
	for (const { session, right } of others)
		if (!(await holds(person.person, right, session, root)))
			return `crew: session ${session} is in no project of yours, and the person whose message this run answers may not ${WORDS[right]} it, or there is no such session. ${ALLOWED}`;
	return "";
}

const WORDS = { read: "read", send: "write to", stop: "stop" } as const;

/** The sessions `target` reaches: an automation's own, and the one whose answer it waits for. */
async function sessionsOf(target: Target, root: Root): Promise<{ session: SessionId; right: Right }[]> {
	if ("session" in target) return [target];
	const found = await (await root.get(Automations, {})).reaches({ automation: target.automation }, root);
	// Its own plugin says that there is none.
	if (found === null) return [];
	const { writes, waits } = found;
	return [
		{ session: writes, right: "send" as const },
		...(waits === null ? [] : [{ session: waits, right: "read" as const }]),
	];
}

/** Whether `workspace` is there and not archived. */
async function isLive(workspace: WorkspaceId, root: Root): Promise<boolean> {
	const [state] = await (await root.get(Things, {})).archivedOf({ workspaces: [workspace] }, root);
	return state?.archived === false;
}

/**
 * Where `session` is: the nearest @ultimate at a place above it, and its project's name. Found by where things live, not by
 * what is in effect: whoever hides @ultimate in a session doesn't take the session out of its project.
 */
async function placeOf(
	session: SessionId,
	root: Root,
): Promise<{ readonly ultimate: ThingId | undefined; readonly project: string }> {
	let ultimate: ThingId | undefined;
	let project = "";
	// An archived or removed place would refuse to say.
	if (!(await isLive(session, root))) return { ultimate, project };
	for (let at: WorkspaceId | null = session; at !== null; ) {
		const things = await root.get(ThingsList, { workspace: at, kind: StandingKind.name, from: "here" });
		const listed = await things.list.watch(root);
		await listed.stop();
		ultimate ??= listed.value.rows[0]?.thing;
		const place: Reference<typeof Workspace> = await root.get(Workspace, { workspace: at });
		const info = await until(place.info, () => true, root);
		if (project === "" && info.kind === Project.name) project = info.name;
		at = info.parent;
	}
	return { ultimate, project };
}

/** Whether `person` has `right` on the agents of `session` now; nobody has any on an archived or removed one. */
async function holds(person: PersonId, right: Right, session: SessionId, root: Root): Promise<boolean> {
	const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
	return access.answer.value?.ticks.includes(right) === true;
}
