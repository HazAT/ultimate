// Who sees which branch. A reader gets a branch while they may open its session, and paths and commands only with
// `edit`. Both are decided here, on the server: nothing else reaches their connection.
import { createHash } from "node:crypto";
import {
	ArchivedList,
	allow,
	BACKGROUND_CONTEXT,
	type Caller,
	CallerKey,
	type Context,
	type Ctx,
	callerKeyOf,
	constant,
	deny,
	type FacetHost,
	type FollowAttachment,
	type FollowObserver,
	isChordError,
	type OrderedMember,
	oneOf,
	ordered,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	RolePlaces,
	reportError,
	type Schema,
	type SessionId,
	type Static,
	sleep,
	sortedSplices,
	type Watchable,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { asksPeople } from "../shared/questions.ts";
import { OpenSessions } from "./contract.server.ts";
import { Branch, type BranchId, Logged, QueueItem, RepositoryId } from "./contract.ts";
import { plainLogged, plainSteps, withoutPaths } from "./plain.ts";
import { branchesPlugin } from "./plugin.ts";
import { LandingApproval, StoppedRequest } from "./request.ts";
import { SessionsNow } from "./sidebar.ts";
import { BranchesStore, type StoredBranch } from "./stored.ts";

type Party = Exclude<Caller, { readonly kind: "server" }>;
type Person = Extract<PiRoamPrincipal, { readonly kind: "person" }>;
type Host = ServerRuntime["host"];

const BranchOrder = ordered(Branch, { key: ["branch"], order: ["branch"], direction: "desc" });
const QueueOrder = ordered(QueueItem, { key: ["submission"], order: ["submission"] });
const LogOrder = ordered(Logged, { key: ["submission"], order: ["submission"], direction: "desc" });

/** A repository's branches, queue and log as caller `caller` gets them; `edit`: they may configure it. */
export const Seen = branchesPlugin.local("seen", {
	version: 4, // who and why
	params: { repository: RepositoryId, caller: CallerKey, edit: oneOf("", "edit") },
	members: { branches: BranchOrder, queue: QueueOrder, log: LogOrder },
});

/** All rows: a live query wants a number. */
const ALL = 1_000_000;

export function serveSight(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(OpenSessions, ({ caller }, self) => {
		const runtime = self.registry(ServerRuntime);
		return {
			sessions: self.follow<SessionId[]>((observer, ctx) =>
				followOpen(partyOf(caller), runtime.value.host, observer, ctx),
			),
		};
	});
	host.serve(
		SessionsNow,
		(_params, principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			// Only a person is admitted.
			const caller = callerKeyOf({ kind: "person", person: (principal as Person).person });
			const mayOpen = async (asked: readonly SessionId[], root: Ctx<PiRoamPrincipal>) => {
				const open = new Set((await root.get(OpenSessions, { caller })).sessions.value);
				return asked.filter((session) => open.has(session));
			};
			return {
				open: self.derive([self.get(OpenSessions, { caller }).sessions], ([sessions]) =>
					createHash("sha256").update(sessions.toSorted().join()).digest("base64url"),
				),
				there: ({ sessions }, ctx) => runtime.value.host.root((root) => mayOpen(sessions, root), ctx),
				asking: ({ sessions }, ctx) =>
					runtime.value.host.root(async (root) => {
						const asking: SessionId[] = [];
						// What the plugin itself asks owners shows at the branch.
						const but = [LandingApproval.name, StoppedRequest.name];
						for (const session of await mayOpen(sessions, root))
							try {
								if (await asksPeople(session, runtime.value.host, root, ...but)) asking.push(session);
							} catch (error) {
								// One that can't be read holds up no other.
								if (ctx.abortSignal?.aborted) throw error;
								reportError(`branches: whether session ${session} waits for people`, error, ctx);
							}
						return asking;
					}, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({}) : deny("branches: only a person has a sidebar")),
		},
	);
	host.serve(Seen, ({ repository, caller, edit }, self) => {
		const store = self.get(BranchesStore, {});
		const party = caller === SERVER ? undefined : partyOf(caller);
		const all = self.liveQuery(store.stored.ofRepository, { repository }, { first: ALL });
		const hues = self.liveQuery(store.hues.ofRepository, { repository }, { first: ALL });
		const waiting = self.liveQuery(store.queue.ofRepository, { repository }, { first: ALL });
		const landing = self.liveQuery(store.landings.open, { repository }, { first: ALL });
		const settled = self.liveQuery(store.landings.settled, { repository }, { first: ALL });
		const whole = party === undefined || edit === "edit";
		const seen =
			party === undefined
				? self.derive([all], ([{ rows }]) => rows.map(({ branch }) => branch))
				: self.derive([all, self.get(OpenSessions, { caller }).sessions], ([{ rows }, sessions]) => {
						const open = new Set(sessions);
						const seen = rows.filter((row) => sees(party, edit === "edit", row, open));
						const ids = new Set(seen.map(({ branch }) => branch.branch));
						return seen.map(({ branch }) => shownTo(party, edit === "edit", branch, open, ids));
					});
		const rows = self.derive([seen, hues], ([branches, { rows: given }]) => {
			const of = new Map(given.map(({ branch, hue }) => [branch, hue]));
			return branches.map((branch) => ({ ...branch, hue: of.get(branch.branch) ?? null }));
		});
		const queue = self.derive([rows, waiting, landing], ([shown, { rows }, { rows: logged }]) => {
			const branches = new Set(shown.map(({ branch }) => branch));
			return rows
				.filter(({ branch }) => branches.has(branch))
				.map((item) => {
					const on = logged.find(({ submission }) => submission === item.submission);
					const { steps, tries } = item.state === "landing" && on !== undefined ? on : NO_STEPS;
					return whole
						? { ...item, steps, tries }
						: { ...item, step: withoutCommand(item.step), steps: plainSteps(steps), tries };
				});
		});
		const log = self.derive([rows, settled], ([shown, { rows }]) => {
			const branches = new Set(shown.map(({ branch }) => branch));
			const seen = rows.filter(({ branch }) => branches.has(branch));
			return whole ? seen : seen.map(plainLogged);
		});
		return {
			branches: self.ordered<Branch>((observer, ctx) => followRows(rows, BranchOrder, observer, ctx)),
			queue: self.ordered<QueueItem>((observer, ctx) => followRows(queue, QueueOrder, observer, ctx)),
			log: self.ordered<Logged>((observer, ctx) => followRows(log, LogOrder, observer, ctx)),
		};
	});
}

const SERVER = "server" as CallerKey;

/** Whether `caller` may see `row`, whose readers are those of its session; before that is made, of its starter's. */
function sees(caller: Party, edit: boolean, { branch, gone }: StoredBranch, open: ReadonlySet<SessionId>): boolean {
	const { session, startedBy } = branch;
	if (caller.kind === "agent" && (session === caller.session || startedBy === caller.session)) return true;
	// Its session was deleted: somebody still has to be able to discard what it left.
	return open.has(session ?? startedBy) || (gone && edit);
}

/** `branch` as `caller`, who sees it and the branches `seen`, gets it. */
function shownTo(
	caller: Party,
	edit: boolean,
	branch: Branch,
	open: ReadonlySet<SessionId>,
	seen: ReadonlySet<BranchId>,
): Branch {
	const { startedBy, waitsFor, who } = branch;
	const mayOpen = (session: string) =>
		open.has(session as SessionId) || (caller.kind === "agent" && session === caller.session);
	const shown = {
		...branch,
		startedBy: mayOpen(startedBy) ? startedBy : ("" as SessionId),
		who: who === null ? null : who.map((input) => (mayOpen(input.session) ? input : { ...input, session: "" })),
		waitsFor: waitsFor === null || seen.has(waitsFor) ? waitsFor : ("" as BranchId),
	};
	return edit ? shown : withoutPaths(shown);
}

/** `branch` as `caller` gets it, without the id of the one it waits for; `undefined` while they may not see it. */
export async function asSeen(
	row: StoredBranch,
	caller: Caller,
	edit: boolean,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Branch | undefined> {
	return (await seenBy(caller, edit, ctx))(row);
}

/** `asSeen` for many rows: the sessions `caller` sees are read once. */
export async function seenBy(
	caller: Caller,
	edit: boolean,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<(row: StoredBranch) => Branch | undefined> {
	if (caller.kind === "server") return (row) => row.branch;
	const { sessions } = await ctx.get(OpenSessions, { caller: callerKeyOf(caller) });
	const open = new Set(sessions.value);
	return (row) => (sees(caller, edit, row, open) ? shownTo(caller, edit, row.branch, open, NONE) : undefined);
}

const NONE: ReadonlySet<BranchId> = new Set();

const NO_STEPS: Pick<QueueItem, "steps" | "tries"> = { steps: [], tries: 0 };

const withoutCommand = (step: string) => step.split(":")[0] ?? "";

/** The caller of a person's or an agent's key, as `callerKeyOf` writes it. */
function partyOf(key: CallerKey): Party {
	const id = key.slice(key.indexOf(":") + 1);
	if (key.startsWith("person:")) return { kind: "person", person: id as Extract<Party, { kind: "person" }>["person"] };
	if (key.startsWith("worker:")) return { kind: "agent", session: id as SessionId };
	throw new Error(`branches: ${key} is nobody who sees sessions`);
}

/** Follows the sessions Pi Roam's own lists show `caller`, live and archived: each value has all of them, never some pages. */
export async function followOpen(
	caller: Party,
	host: Host,
	observer: FollowObserver<unknown>,
	context: Context,
): Promise<FollowAttachment<SessionId[]>> {
	const { context: own, cancel } = withCancel(context);
	const principal: PiRoamPrincipal =
		caller.kind === "person"
			? { kind: "person", person: caller.person, name: "" }
			: { kind: "worker", session: caller.session };
	const first = Promise.withResolvers<SessionId[]>();
	own.abortSignal?.addEventListener("abort", () => first.reject(own.abortSignal?.reason), { once: true });
	const found: { live?: readonly SessionId[]; archived?: readonly SessionId[] } = {};
	const told = () => {
		if (own.abortSignal?.aborted || found.live === undefined || found.archived === undefined) return;
		const value = [...found.live, ...found.archived];
		first.resolve(value);
		observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, own);
	};
	const kind = SessionWorkspace.name;
	const places = { under: PI_WORKSPACE, kind, containers: false, makes: "", activity: false };
	const archive = { workspace: PI_WORKSPACE, screen: branchesPlugin.name };
	void asCaller(
		host,
		principal,
		(ctx) => ctx.get(RolePlaces, places),
		({ rows }) => {
			found.live = rows.map(({ workspace }) => workspace as SessionId);
			told();
		},
		own,
	);
	void asCaller(
		host,
		principal,
		(ctx) => ctx.get(ArchivedList, archive),
		({ rows }) => {
			found.archived = rows.map(({ workspace }) => workspace as SessionId);
			told();
		},
		own,
	);
	return { value: await first.promise, detach: cancel };
}

type Rows<Row> = { rows: Row[]; moreAfter: boolean };
/** A list of Pi Roam's; `more`: one it gives in pages. */
type Listed<Row> = { readonly list: Watchable<Rows<Row>>; more?(ctx: Ctx<PiRoamPrincipal>): Promise<unknown> };

/**
 * Follows a list as `principal` until `context` ends: `tell` hears its rows once all pages are there, and none while it has
 * none for them.
 */
async function asCaller<Row>(
	host: Host,
	principal: PiRoamPrincipal,
	open: (ctx: Ctx<PiRoamPrincipal>) => Promise<Listed<Row>>,
	tell: (list: { rows: Row[] }) => void,
	context: Context,
): Promise<void> {
	for (let delay = 1_000; ; delay = Math.min(delay * 2, 60_000)) {
		try {
			await host.root(
				async (ctx) => {
					const held = await open(ctx);
					const watch = await held.list.watch(ctx);
					const failed = Promise.withResolvers<never>();
					// It may fail before anything waits for it below, as when the reader goes this moment.
					// biome-ignore lint/plugin/silent-catch: awaited below; this only keeps a rejection before that from counting as unhandled.
					failed.promise.catch(() => {});
					const hear = (now: Rows<Row>) => {
						if (now.moreAfter && held.more !== undefined) held.more(ctx).catch(failed.reject);
						else tell(now);
					};
					hear(watch.value);
					watch.start(async (call) => hear(call.kind === "value" ? call.value : { rows: [], moreAfter: false }));
					await Promise.race([watch.closed, failed.promise]);
				},
				context,
				{ principal },
			);
		} catch (error) {
			if (context.abortSignal?.aborted) return;
			if (!isChordError(error, "forbidden")) reportError("branches: a reader's sessions", error, BACKGROUND_CONTEXT);
		}
		if (context.abortSignal?.aborted) return;
		tell({ rows: [] });
		try {
			await sleep(delay, context);
		} catch {
			return;
		}
	}
}

/** Follows `rows` as ordered member `order`, each change told as the splices that make it. */
async function followRows<S extends Schema>(
	rows: Watchable<Static<S>[]>,
	order: OrderedMember<S>,
	observer: FollowObserver<unknown>,
	context: Context,
): Promise<FollowAttachment<Static<S>[]>> {
	const sorted = (now: Static<S>[]) => [...now].sort((a, b) => order.compare(a, b));
	const watch = await rows.watch(context);
	let shown = sorted(watch.value);
	watch.start(async (call, ctx) => {
		if (call.kind === "failed") return observer.advance(call, ctx);
		const next = sorted(call.value);
		const ops = sortedSplices(shown, next, order);
		shown = next;
		observer.advance({ kind: "value", value: next, ops, retired: false }, ctx);
	});
	return { value: shown, detach: () => void watch.stop() };
}
