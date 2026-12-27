// The server side: who gets to know of a marked answer, and whom an agent may mark one for.
import {
	allow,
	arr,
	type Context,
	type Ctx,
	callerKeyOf,
	constant,
	defineFacet,
	deny,
	type FollowAttachment,
	type FollowObserver,
	invalid,
	NO_TIME,
	PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	until,
	type Watchable,
	Workspace,
	whileFollowed,
	withAbortSignal,
	withCancel,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { People, RolePersons, ServerRuntime, SessionAccess, serveSelections } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import type { SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import { ownWorker } from "../shared/admit.ts";
import { followEach } from "../shared/follow-each.ts";
import { AskFirst, MARK, Marked, UnreadNow, UnreadSessions, UnreadToolsKind } from "./contract.ts";
import { Marks } from "./own.ts";
import { unreadPlugin } from "./plugin.ts";
import { serveStore, UnreadStore } from "./store.ts";

const Switches = unreadPlugin.thingValue(UnreadToolsKind, "switches", switchesValue([MARK]));

/** All rows: a live query wants a number. */
const ALL = 1_000_000;

/** The marked answers of `person` in the chats they may read now. */
const OwnMarks = unreadPlugin.local("own-marks", {
	version: 1,
	params: { person: PersonId },
	members: { marked: whileFollowed(arr(Marked)) },
});

export default defineFacet((host, self) => {
	serveToolSwitches(host, UnreadToolsKind, [MARK], Switches);
	serveStore(host);
	self.contribute(Preferences, [AskFirst]);
	serveSelections(host, [UnreadSessions]);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(UnreadStore, {})).forget({ session }, ctx);
	});
	host.serve(OwnMarks, ({ person }, self) => {
		const runtime = self.registry(ServerRuntime);
		const all = self.liveQuery(self.get(UnreadStore, {}).marks.of, { person }, { first: ALL });
		const mine = self.derive([all], ([{ rows }]) => rows);
		return {
			marked: self.follow<Marked[]>((observer, ctx) =>
				followReadable(person, mine, runtime.value.host, observer, ctx),
			),
		};
	});
	host.serve(
		UnreadNow,
		(_params, principal, _admitted, self) => {
			// Only a person is admitted.
			const { person } = principal as Extract<PiRoamPrincipal, { readonly kind: "person" }>;
			const store = self.get(UnreadStore, {});
			return {
				marked: self.derive([self.get(OwnMarks, { person }).marked], ([marked]) => marked),
				seen: ({ ids }, ctx) => store.seen({ person, ids }, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({}) : deny("unread: only a person reads")),
		},
	);
	host.serve(
		Marks,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const store = self.get(UnreadStore, {});
			return {
				mark: ({ call, to, ...mark }, ctx) =>
					runtime.value.host.root(async (root) => {
						await untilBusy(session, root);
						const people = await readersOf(session, to, root);
						const id = `${session}:${call}`;
						await store.put({ ...mark, session, id, people: people.map(({ person }) => person) }, root);
						return people.map(({ name }) => name);
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
});

/**
 * Follows those of `marks` whose chat `person` may read, which is less than opening its session. An archived or removed
 * session gives nobody anything, and one not known yet, or not to be known, counts as not theirs.
 */
async function followReadable(
	person: PersonId,
	marks: Watchable<Marked[]>,
	host: ServerRuntime["host"],
	observer: FollowObserver<unknown>,
	context: Context,
): Promise<FollowAttachment<Marked[]>> {
	const { context: own, cancel } = withCancel(context);
	const first = Promise.withResolvers<Marked[]>();
	// Given up before anybody waits for it.
	// biome-ignore lint/plugin/silent-catch: awaited below; this only keeps a rejection before that from counting as unhandled.
	first.promise.catch(() => {});
	own.abortSignal?.addEventListener("abort", () => first.reject(own.abortSignal?.reason), { once: true });
	let rows: readonly Marked[] = [];
	let readable: ReadonlySet<SessionId> = new Set();
	const tell = () => {
		if (own.abortSignal?.aborted) return;
		const value = rows
			.filter(({ at, session }) => at !== NO_TIME && readable.has(session))
			.sort((a, b) => a.at - b.at);
		observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, own);
		return value;
	};
	type Access = { readonly ticks: readonly string[] } | null;
	const access = followEach<SessionId, Access>(
		(session, ctx) => {
			const held = host.hold(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) }, ctx);
			return { value: held.answer, release: () => held.release() };
		},
		(answers, answered) => {
			readable = new Set([...answers].flatMap(([session, now]) => (now?.ticks.includes("read") ? [session] : [])));
			const value = tell();
			if (answered && value !== undefined) first.resolve(value);
		},
		own,
	);
	const watch = await marks.watch(own);
	const take = (now: readonly Marked[]) => {
		rows = now;
		access.sync(new Set(rows.map(({ session }) => session)));
		tell();
	};
	watch.start(async (call) => take(call.kind === "value" ? call.value : []));
	take(watch.value);
	return {
		value: await first.promise,
		detach: () => {
			access.stop();
			cancel();
		},
	};
}

/**
 * Until the facts of `session` say that it runs, as it does while its agent calls a tool: from then on a rest means that
 * the run has ended, also for a job that a restart cut off.
 */
async function untilBusy(session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const { activity } = withTicks(await root.get(Workspace, { workspace: session }), "present")!;
	const bounded = withAbortSignal(AbortSignal.timeout(REPORTED_MS), root);
	await until(activity, ({ summary }) => (summary as SessionSummary | null)?.run === "busy", bounded);
}
/** How long a session may take to report that it runs, in ms. */
const REPORTED_MS = 10_000;

/** Those of `to` by name, refused unless all of them may read `session`; left out, everybody who may write there. */
async function readersOf(session: SessionId, to: readonly PersonId[] | undefined, root: Ctx<PiRoamPrincipal>) {
	const people = await root.get(People, {});
	const { persons } = await root.get(RolePersons, { workspace: PI_WORKSPACE });
	const found: { person: PersonId; name: string }[] = [];
	for (const person of new Set(to ?? persons.value)) {
		const callerKey = callerKeyOf({ kind: "person", person });
		const { answer } = await root.get(SessionAccess, { session, callerKey });
		const may = answer.value?.ticks.includes(to === undefined ? "send" : "read") === true;
		const name = may ? (await people.named({ person }, root))?.name : undefined;
		if (name !== undefined) found.push({ person, name });
		else if (to !== undefined)
			throw invalid("args", `unread: ${person} can't read this chat. Name only people who can, or leave \`to\` out`);
	}
	return found;
}
