// Messages to other agents, on the server: the persisted job that waits for the answer to one, whatever happens meanwhile, and
// brings it back as far as everybody who reads there may know it. The person's own page sends the message.
import { createHash } from "node:crypto";
import {
	and,
	type Ctx,
	callerKeyOf,
	EpochMs,
	epochNow,
	epochOf,
	eq,
	type FacetHost,
	forbidden,
	idOf,
	invalid,
	type JobHandle,
	lt,
	method,
	nul,
	obj,
	oneOf,
	PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	queries,
	query,
	type Reference,
	SessionId,
	type Static,
	sleep,
	str,
	union,
	Workspace,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { RolePersons, ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { GlobalNow, projectsHere, ultimateAt } from "../agent/contract.server.ts";
import { RepositoryKind } from "../branches/contract.ts";
import { peopleWith } from "../shared/admit.ts";
import { mainOf } from "../shared/agents.ts";
import { untilDone } from "../shared/deliver.ts";
import { nearest } from "../shared/things.ts";
import { ChatOwner } from "../specialists/contract.server.ts";
import { SpecialistsKind } from "../specialists/contract.ts";
import {
	type AnsweredData,
	CrossId,
	Crossings,
	type CrossStep,
	CrossWorker,
	type Looked,
	OWN_LABEL,
	SEND_MS,
	SHOWN_MAX,
	type Which,
} from "./at.ts";
import { messages } from "./messages.ts";
import { crewPlugin } from "./plugin.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];

const Row = {
	cross: str(),
	/** Where it was written, and to whom it goes. */
	session: SessionId,
	conversation: str<ConversationKey>(),
	to: SessionId,
	there: str<ConversationKey>(),
	label: str(),
	which: str<Which>(),
	person: PersonId,
	name: str(),
	/** Its start, as it is shown, and what tells the whole of it from any other. */
	text: str(),
	digest: str(),
	/** When its page said last that it is about to send it. */
	at: EpochMs,
	/**
	 * `held`: its answer waits for whoever asked to bring it in. `dropped`: its page gave up, so it is shown only if it arrives
	 * late. Kept a while after its end: `over`, it arrived; `never`, it didn't.
	 */
	step: str<CrossStep | "held" | "dropped" | "over" | "never">(),
};
export const Table = crewPlugin.table("crossings", { version: 1, columns: Row, key: ["cross"] });
const Cross = obj(Row);
type Cross = Static<typeof Cross>;
const One = obj({ cross: CrossId });

/** `at`: which wait for it this is. */
const CrossArgs = obj({ cross: CrossId, at: EpochMs });
const CrossJob = crewPlugin.job("cross", {
	version: 1,
	args: CrossArgs,
	result: obj({}),
	persist: { resume: "rerun" },
});

/** Server code of this plugin only: it checks no caller. */
export const CrossStore = crewPlugin.local("cross-store", {
	version: 1,
	params: {},
	members: {
		of: queries(Cross, { session: obj({ session: SessionId }) }),
		/** Keeps it and waits for it, anew where that was given up. Refused where another message has its id. */
		expect: method(Cross),
		one: method(One, union([Cross, nul()])),
		/** `dropped` only where it hasn't arrived. */
		step: method(obj({ cross: CrossId, step: oneOf("dropped", "over") })),
		forget: method(obj({ session: SessionId })),
	},
});

/** All rows: a live query wants a number. */
const ALL = 1_000_000;
/** How long after its page spoke last a message may take to arrive, in ms, and how often it is looked for. */
const ARRIVES_MS = 2 * SEND_MS;
const GLANCE_MS = 500;
/** How long one that is over is kept, in ms. */
const KEPT_MS = 86_400_000;
/** The steps in which it waits for an answer, as people see it. */
const OPEN: ReadonlySet<string> = new Set(["sending", "queued", "placed"]);
/** The steps of one that isn't known to have arrived. */
const AWAY: ReadonlySet<string> = new Set(["sending", "dropped", "never"]);
/** How long it may take to find out who may read an answer, in ms: without that nobody is told its words. */
const READERS_MS = 20_000;

/** Each wait is a job of its own: the one before it may be about to end. */
const keyOf = ({ cross, at }: Static<typeof CrossArgs>) => `${cross}:${at}`;

const refused = (why: "crossNoWrite") =>
	forbidden("crew: this message can't go to that agent", { message: messages.message(why) });

export function serveCrossings(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(CrossStore, (_params, self) => {
		const table = self.table(Table);
		const runtime = self.registry(ServerRuntime);
		const jobs: JobHandle<Static<typeof CrossArgs>, unknown, undefined> = self.job(CrossJob, {
			run: async ({ cross }, ctx) => {
				const stepped = (step: Cross["step"]) =>
					self.tx(async (tx) => {
						const row = await tx.get(table, { cross });
						if (row !== undefined && row.step !== step) tx.put(table, { ...row, step });
					}, ctx);
				/** Whether nobody waits for it any more: not where its page spoke again since `at`. */
				const givenUp = (at: EpochMs) =>
					self.tx(async (tx) => {
						const row = await tx.get(table, { cross });
						if (row !== undefined && row.at !== at) return false;
						if (row !== undefined) tx.put(table, { ...row, step: "never" });
						return true;
					}, ctx);
				const attempt = async (root: Root) => {
					const row = await one({ cross }, root);
					// Its chat was deleted, or it ended already.
					if (row === null || ["held", "over", "never"].includes(row.step)) return true;
					// Archived: it hears once it is restored.
					if ((await stateOf(row.session, root)) !== "live") return false;
					const ended = await followed(row, stepped, () => one({ cross }, root), runtime.value.host, root);
					if (ended === undefined) return true;
					const { row: now, end } = ended;
					if (end === undefined) return givenUp(now.at);
					if ((await stateOf(row.session, root)) !== "live") return false;
					const shown = await tell(now, end, runtime.value.host, root);
					if (shown === "unsent") return givenUp(now.at);
					await stepped(shown === "held" ? "held" : "over");
					return true;
				};
				await untilDone(`crew: message ${cross}`, () => runtime.value.host.root(attempt, ctx), ctx);
				return {};
			},
			// Cut off by crashes, which say nothing about the message.
			finish: ({ kind, args }, tx) => {
				if (kind === "failed") tx.start(jobs, args, { key: keyOf(args) });
			},
		});
		const one = ({ cross }: Static<typeof One>, ctx: Root) =>
			self.tx(async (tx) => (await tx.get(table, { cross })) ?? null, ctx);
		return {
			of: self.queries(
				table,
				{ map: (row) => row },
				{ session: ({ session }: { session: SessionId }) => query(Table).where((row) => eq(row.session, session)) },
			),
			expect: (row, ctx) =>
				self.tx(async (tx) => {
					const { cross, at } = row;
					const there = await tx.get(table, { cross });
					if (there !== undefined) {
						// An id is its sender's own, and one message's.
						const same = (["person", "session", "to", "digest"] as const).every(
							(each) => there[each] === row[each],
						);
						if (!same) throw invalid("args", "crew: this id is another message's");
						if (!AWAY.has(there.step)) return null;
						tx.put(table, { ...there, at, step: "sending" });
						if (there.step === "never") tx.start(jobs, { cross, at }, { key: keyOf({ cross, at }) });
						return null;
					}
					for (const step of ["over", "never"] as const)
						tx.deleteWhere(table, (each) => and(eq(each.step, step), lt(each.at, epochOf(at - KEPT_MS))));
					tx.put(table, row);
					tx.start(jobs, { cross, at }, { key: keyOf({ cross, at }) });
					return null;
				}, ctx),
			one,
			step: ({ cross, step }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(table, { cross });
					// It may have arrived in that moment.
					if (row !== undefined && (step === "over" || row.step === "sending")) tx.put(table, { ...row, step });
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(table, (row) => eq(row.session, session));
					return null;
				}, ctx),
		};
	});
	host.serve(
		Crossings,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(CrossStore, {});
			const runtime = self.registry(ServerRuntime);
			const rows = self.liveQuery(store.of.session, { session }, { first: ALL });
			return {
				open: self.derive([rows], ([{ rows }]) =>
					rows.flatMap(({ cross, person, step }) =>
						OPEN.has(step) ? [{ cross, person, step: step as CrossStep }] : [],
					),
				),
				held: self.derive([rows], ([{ rows }]) =>
					rows.flatMap(({ cross, step }) => (step === "held" ? [cross] : [])),
				),
				expect: ({ cross, to, text }, ctx) => {
					// The link's own principal, never an argument: nobody asks in another's name, and no agent at all.
					const { principal } = ctx;
					if (principal?.kind !== "person") throw refused("crossNoWrite");
					const { person, name } = principal;
					return runtime.value.host.root(async (root) => {
						for (const at of [session, to])
							if (to === session || !(await may(person, "send", at, root))) throw refused("crossNoWrite");
						const conversation = await mainOf(session, root);
						const there = await mainOf(to, root);
						if (conversation === undefined || there === undefined) throw refused("crossNoWrite");
						const who = await whoIs(to, session, runtime.value, root);
						if (who === undefined) throw refused("crossNoWrite");
						const asked = { cross, session, conversation, to, there, ...who, person, name };
						const shown = text.slice(0, SHOWN_MAX).toWellFormed();
						const digest = createHash("sha256").update(text).digest("base64url");
						await store.expect({ ...asked, text: shown, digest, at: epochNow(), step: "sending" }, root);
						return { conversation: there };
					}, ctx);
				},
				drop: ({ cross }, ctx) => {
					const { principal } = ctx;
					return runtime.value.host.root(async (root) => {
						const row = await store.one({ cross }, root);
						if (principal?.kind !== "person" || row?.person !== principal.person || row.session !== session)
							return { arrived: false };
						const looked = AWAY.has(row.step) && (await lookedAt(row, null, runtime.value.host, root));
						const arrived = looked === false || looked.kind !== "none";
						if (!arrived) await store.step({ cross, step: "dropped" }, root);
						return { arrived };
					}, ctx);
				},
				bring: ({ cross }, ctx) => {
					const { principal } = ctx;
					return runtime.value.host.root(async (root) => {
						const row = await store.one({ cross }, root);
						// Whoever asked, while they may read it there and write here.
						const isTheirs =
							principal?.kind === "person" &&
							row?.session === session &&
							row.step === "held" &&
							row.person === principal.person &&
							(await may(row.person, "read", row.to, root)) &&
							(await may(row.person, "send", session, root));
						if (!isTheirs)
							throw forbidden("crew: this answer isn't theirs to bring in", {
								message: messages.message("crossNotYours"),
							});
						const looked = await lookedAt(row, null, runtime.value.host, root);
						if (looked.kind !== "ended") throw refused("crossNoWrite");
						const { kind: _, ...end } = looked;
						const theirs = async (at: Root) => {
							const [there, here] = await Promise.all([
								accessOf(row.person, row.to, at),
								accessOf(row.person, session, at),
							]);
							return () => there("read") && here("send");
						};
						if ((await tell(row, end, runtime.value.host, root, theirs)) === "held")
							throw refused("crossNoWrite");
						return store.step({ cross, step: "over" }, root);
					}, ctx);
				},
			};
		},
		{
			admit: READERS,
		},
	);
}

const READERS = peopleWith("read", "crew: only people who may read this session see what was sent from it");

type End = Pick<AnsweredData, "end" | "said" | "cut" | "shared" | "at">;

/**
 * Waits for what becomes of `row`'s message; the row as it stands then. Without `end` its page gave up and it never arrived;
 * `undefined`: its chat was deleted.
 */
async function followed(
	row: Cross,
	stepped: (step: CrossStep) => Promise<unknown>,
	now: () => Promise<Cross | null>,
	host: Host,
	root: Root,
): Promise<{ readonly row: Cross; readonly end: End | undefined } | undefined> {
	const { session, conversation, to } = row;
	const asked = () =>
		onWorker(session, host, root, async (worker, at) => {
			const stands = await audience(row, at);
			await worker.asked({ conversation, data: aboutOf(row, stands()) }, at);
		});
	let known: "queued" | "placed" | null = null;
	for (;;) {
		const state = await stateOf(to, root);
		const looked: Looked | "archived" | "gone" =
			state !== "live"
				? state
				: await lookedAt(row, known, host, root).catch(async (error) => {
						root.abortSignal?.throwIfAborted();
						// Its process ends with the session.
						const state = await stateOf(to, root);
						if (state === "live") throw error;
						return state;
					});
		const stands = await now();
		if (stands === null) return undefined;
		const ended = (end: End["end"]) => ({ row: stands, end: { end, said: "", at: epochNow() } });
		if (typeof looked !== "string" && looked.kind === "none") {
			if (AWAY.has(stands.step)) {
				if (Date.now() - stands.at < ARRIVES_MS) {
					await sleep(GLANCE_MS, root);
					continue;
				}
				// Its words are back in the box they came from.
				if (stands.step === "dropped") return { row: stands, end: undefined };
			}
			await asked();
			return ended(AWAY.has(stands.step) ? "unsent" : "unclear");
		}
		if (typeof looked === "string" && AWAY.has(stands.step)) {
			// Nobody saw it arrive before that chat went.
			if (stands.step === "dropped") return { row: stands, end: undefined };
			await asked();
			return ended("unsent");
		}
		// The same again after a restart shows nothing more.
		if (known === null) await asked();
		if (typeof looked === "string") return ended(looked);
		if (looked.kind === "ended") {
			const { kind: _, ...end } = looked;
			return { row: stands, end };
		}
		known = looked.step;
		await stepped(known);
	}
}

/** The id under which Pi Roam's `AgentConversation` keeps a person's message. */
const requestOf = ({ person, cross }: Cross) => `sessions:${person}:${cross}`;

/** Calls `session`'s process, which is held no longer than that: it may rest or be archived while somebody waits. */
const onWorker = <T>(
	session: SessionId,
	host: Host,
	root: Root,
	act: (worker: Reference<typeof CrossWorker>, at: Root) => Promise<T>,
): Promise<T> => host.root(async (at) => act(await at.get(CrossWorker, { session }), at), root);

const lookedAt = (row: Cross, known: "queued" | "placed" | null, host: Host, root: Root): Promise<Looked> =>
	onWorker(row.to, host, root, (worker, at) =>
		worker.look({ conversation: row.there, request: requestOf(row), known }, at),
	);

/** `row` as it stands in its chat; not `named` where a reader may not know that agent. */
const aboutOf = ({ cross, to, label, which, person, name, text }: Cross, named: boolean) => ({
	...{ cross, to, person, name, text },
	label: named ? label : "",
	// That there is one above all projects is for owners.
	which: !named && which === "global" ? ("other" as const) : which,
});

/**
 * Says in its chat what became of it, with the other agent's name and words where `reads`, `audience` when left out, says so;
 * answers how it stands there.
 */
const tell = (
	row: Cross,
	end: End,
	host: Host,
	root: Root,
	reads?: (at: Root) => Promise<() => boolean>,
): Promise<End["end"]> =>
	onWorker(row.session, host, root, async (worker, at) => {
		const stands = await (reads?.(at) ?? audience(row, at));
		await worker.ready(at);
		// Asked last, as things stand in this moment, with nothing to wait for but the writing.
		const may = stands();
		const held = end.end === "answered" ? ("held" as const) : end.end;
		const said = may || end.said === "" ? end : { end: held, said: "", at: end.at };
		const { conversation } = row;
		const brought = reads !== undefined;
		const shown = await worker.answered({ conversation, data: { ...aboutOf(row, may), ...said }, brought }, at);
		return shown.end;
	});

/** Which agent `to` is, seen from `session`, and its name; `undefined`: none that one writes to this way. */
async function whoIs(
	to: SessionId,
	session: SessionId,
	runtime: ServerRuntime,
	root: Root,
): Promise<{ readonly which: Which; readonly label: string } | undefined> {
	if ((await (await root.get(GlobalNow, {})).read({}, root))?.session === to)
		return { which: "global", label: "Ultimate" };
	if ((await ultimateAt(session, runtime, root)) === to) return { which: "own", label: OWN_LABEL };
	const project = (await projectsHere(root)).find(({ ultimate }) => ultimate === to);
	if (project !== undefined) return { which: "other", label: project.name };
	const row = await nearest(session, RepositoryKind.name, "", root);
	const thing = row && idOf(RepositoryKind, row);
	if (thing !== undefined) {
		const repository = await root.get(RepositoryKind.contract, { workspace: row?.from ?? session, thing });
		const listed = await withTicks(repository, "read")!.branches.watch(root);
		await listed.stop();
		const branch = listed.value.rows.find((each) => each.session === to);
		if (branch !== undefined) return { which: "coordinator", label: branch.topic || branch.title };
	}
	// Only one of the project written in, whose thing stands there while the plugin is on.
	const specialists = await nearest(session, SpecialistsKind.name, "", root);
	if (specialists === undefined) return undefined;
	const owner = await (await root.get(ChatOwner, {})).of({ session: to }, root);
	return owner?.project === specialists.from ? { which: "specialist", label: owner.name } : undefined;
}

type Right = "read" | "send";

/** What `person` may do with `session`'s agent, asked anew at each call while `root` lasts; nothing with an archived one. */
async function accessOf(person: PersonId, session: SessionId, root: Root): Promise<(right: Right) => boolean> {
	const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
	return (right) => access.answer.value?.ticks.includes(right) === true;
}

const may = async (person: PersonId, right: Right, session: SessionId, root: Root) =>
	(await accessOf(person, session, root))(right);

async function stateOf(session: SessionId, root: Root): Promise<"live" | "archived" | "gone"> {
	const [found] = await (await root.get(Things, {})).archivedOf({ workspaces: [session] }, root);
	return found === undefined ? "gone" : found.archived ? "archived" : "live";
}

/**
 * Whether the name of the agent of `to` and what it said may stand in `session`: that chat isn't Private, and everybody who
 * may read this one may read it. Asked anew at each call while `root` lasts. No, if it can't be found out, and for Ultimate
 * above all projects, whatever its chat is set to.
 */
async function audience({ session, to, which }: Cross, root: Root): Promise<() => boolean> {
	if (which === "global") return () => false;
	const limited = withAbortSignal(AbortSignal.timeout(READERS_MS), root);
	try {
		const { info } = await root.get(Workspace, { workspace: to });
		const { persons } = await root.get(RolePersons, { workspace: PI_WORKSPACE });
		const reads = new Map<PersonId, () => boolean>();
		for (const person of persons.value) {
			limited.abortSignal?.throwIfAborted();
			const [here, there] = await Promise.all([accessOf(person, session, root), accessOf(person, to, root)]);
			reads.set(person, () => !here("read") || there("read"));
		}
		return () => {
			const now = info.value;
			// Somebody new hasn't been asked about.
			return now.present && !now.private && persons.value.every((person) => reads.get(person)?.() === true);
		};
	} catch {
		root.abortSignal?.throwIfAborted();
		return () => false;
	}
}
