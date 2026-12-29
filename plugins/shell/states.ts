// How a session stands for this person: whether its agent asks something, whether a test runs or an answer is unread, and the
// one state its row says.
import { type EpochMs, RequestInbox, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isToRead } from "../automations/contract.web.ts";
import type { Branch } from "../branches/contract.ts";
import { LandingApproval, SessionsNow, StoppedRequest } from "../branches/contract.web.ts";
import { TestsNow } from "../crew/contract.web.ts";
import { firstSentence, unmarked } from "../shared/first-words.ts";
import { INBOX_ONLY, TO_READ } from "../shared/questions.ts";
import { useMarked } from "../unread/contract.web.ts";
import type { OurBranch, Ours, WorkspaceRow } from "./projects.ts";

const REVISION = ["revision"] as const;
const NOTHING = [] as const;
const OPEN = ["open"] as const;
const SINCE = ["since"] as const;

/** What a session's agent wants of this person: the newest question's own words, or their yes to a landing; and how much it asks. */
type Need = { readonly landing: boolean; readonly text: string; readonly count: number };
type Needs = ReadonlyMap<WorkspaceId, Need>;

/** What the Inbox holds for this person: `needs` by session, `notes` to read by session, `alone` what no session's row says, and all of it. */
type InInbox = {
	readonly needs: Needs;
	readonly notes: ReadonlyMap<WorkspaceId, number>;
	readonly alone: ForYou;
	readonly all: ForYou;
};

/** The sessions whose agent asked something this person can answer. That a branch stopped is no question: it is stuck. */
export function useInbox(): InInbox {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	const [inbox, setInbox] = useState(EMPTY);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision is what asks for the page again.
	useEffect(() => {
		if (held === undefined) return;
		let shown = true;
		void overlap(async (ctx) => {
			// All of it: many news may stand above a question.
			let { rows, next } = await held.plain.actionablePage({ limit: 100 }, ctx);
			while (next !== undefined) {
				const page = await held.plain.actionablePage({ limit: 100, after: next }, ctx);
				rows = [...rows, ...page.rows];
				next = page.next;
			}
			return rows;
		}).then((reply) => {
			if (!shown || reply.kind !== "done") return;
			const needs = new Map<WorkspaceId, Need>();
			const notes = new Map<WorkspaceId, number>();
			const rows = reply.value;
			const countOf = (some: typeof rows): ForYou => {
				const news = some.filter((row) => isToRead(row) || TO_READ.has(row.type)).length;
				return { waits: some.length - news, news };
			};
			// Newest first.
			for (const { type, description, conversation } of rows)
				if (conversation && TO_READ.has(type))
					notes.set(conversation.session, (notes.get(conversation.session) ?? 0) + 1);
				else if (conversation && !INBOX_ONLY.has(type) && type !== StoppedRequest.name) {
					const newest = needs.get(conversation.session);
					const need = newest ?? {
						landing: type === LandingApproval.name,
						text: firstSentence(description),
						count: 0,
					};
					needs.set(conversation.session, { ...need, count: need.count + 1 });
				}
			const alone = rows.filter(({ type, conversation }) => !conversation || INBOX_ONLY.has(type));
			setInbox({ needs, notes, alone: countOf(alone), all: countOf(rows) });
		});
		return () => {
			shown = false;
		};
	}, [held, revision, overlap]);
	return inbox;
}
const NONE: ReadonlySet<WorkspaceId> = new Set();

/** What there is for this person: how much waits for their answer or their doing, and how many marked answers are only to be read. */
export type ForYou = { readonly waits: number; readonly news: number };
export const NOTHING_FOR_YOU: ForYou = { waits: 0, news: 0 };
const EMPTY: InInbox = { needs: new Map(), notes: new Map(), alone: NOTHING_FOR_YOU, all: NOTHING_FOR_YOU };

/** The same at a session, and why its answers are marked, the newest first. */
type Unread = ForYou & {
	readonly reasons: readonly string[];
	readonly ids: readonly string[];
};
export type Unreads = ReadonlyMap<WorkspaceId, Unread>;
const NONE_UNREAD: Unread = { ...NOTHING_FOR_YOU, reasons: [], ids: [] };

/** `needs` and `notes` with the answers marked as meant for this person (`ultimate.unread`; none without it). */
export function useUnreads(needs: Needs, notes: ReadonlyMap<WorkspaceId, number>): Unreads {
	const { marked } = useMarked();
	return useMemo(() => {
		const unreads = new Map<WorkspaceId, Unread>(
			[...needs].map(([session, { count }]) => [session, { ...NONE_UNREAD, waits: count }]),
		);
		for (const [session, count] of notes) {
			const at = unreads.get(session) ?? NONE_UNREAD;
			unreads.set(session, { ...at, news: at.news + count });
		}
		for (const { id, session, reason } of marked ?? []) {
			const { waits, news, reasons, ids } = unreads.get(session) ?? NONE_UNREAD;
			unreads.set(session, {
				waits,
				news: news + 1,
				reasons: [...new Set([unmarked(reason), ...reasons])],
				ids: [...ids, id],
			});
		}
		return unreads;
	}, [needs, notes, marked]);
}

/** How many open goals wait for this person: none where @ultimate asks them already, as both are one matter. */
export const goalWaits = ({ goal, ultimate }: Pick<Ours, "goal" | "ultimate">, needs: Needs): number =>
	goal === "you" && !(ultimate !== null && needs.has(ultimate)) ? 1 : 0;

/** What there is for this person at `sessions`, and with it the `goals` that wait for them. */
export function forYouIn(unreads: Unreads, sessions: Iterable<WorkspaceId>, goals = 0): ForYou {
	let [waits, news] = [goals, 0];
	for (const session of sessions) {
		const at = unreads.get(session) ?? NOTHING_FOR_YOU;
		waits += at.waits;
		// What a session asks comes first: its news count once that is answered, as its row says.
		news += at.waits > 0 ? 0 : at.news;
	}
	return { waits, news };
}

/**
 * Of the sessions in `rows`, those whose agent waits for people's answers, whoever may give them. Each is asked about
 * when its row says something new (a question ends a run, an answer starts one), or this person's Inbox does (`you`).
 */
export function useAsked(rows: readonly WorkspaceRow[], you: Needs): ReadonlySet<WorkspaceId> {
	const hold = useHeld(SessionsNow, {}, NOTHING);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const [asked, setAsked] = useState<ReadonlySet<WorkspaceId>>(NONE);
	const known = useRef(new Map<WorkspaceId, string>());
	const { tries, failed, worked } = useRetry();
	// biome-ignore lint/correctness/useExhaustiveDependencies: another try asks again about those that failed.
	useEffect(() => {
		if (held === undefined) return;
		const news = new Map(
			rows.flatMap(({ workspace, presence }) => {
				if (presence.kind !== "present") return [];
				const says = `${presence.attention} ${presence.touchedAt} ${you.has(workspace)}`;
				return known.current.get(workspace) === says ? [] : [[workspace, says] as const];
			}),
		);
		const sessions = [...news.keys()].slice(0, ASKED_AT_ONCE).map(sessionOf);
		if (sessions.length === 0) return;
		for (const session of sessions) known.current.set(session, news.get(session)!);
		void overlap((ctx) => held.plain.asking({ sessions }, ctx)).then((reply) => {
			// One that said something new meanwhile was asked about again.
			const current = sessions.filter((session) => known.current.get(session) === news.get(session));
			if (reply.kind !== "done") {
				failed(() => {
					for (const session of current)
						if (known.current.get(session) === news.get(session)) known.current.delete(session);
				});
				return;
			}
			worked();
			setAsked((before) => {
				const next = new Set(before);
				for (const session of current)
					if (reply.value.includes(session)) next.add(session);
					else next.delete(session);
				return next;
			});
		});
	}, [held, rows, you, overlap, tries, failed, worked]);
	return asked;
}

/** Has an effect run again (`tries`) once it `failed`: after 2 s, then ever later, at most a minute. */
function useRetry() {
	const [tries, setTries] = useState(0);
	const delay = useRef(FIRST_RETRY);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);
	const failed = useCallback((before: () => void = () => {}) => {
		setTimeout(before, delay.current);
		clearTimeout(timer.current);
		timer.current = setTimeout(() => setTries((count) => count + 1), delay.current);
		delay.current = Math.min(delay.current * 2, 60_000);
	}, []);
	const worked = useCallback(() => {
		delay.current = FIRST_RETRY;
	}, []);
	return { tries, failed, worked };
}
const FIRST_RETRY = 2_000;

/** The most the server takes; the rest is asked about with the next change. */
const ASKED_AT_ONCE = 200;

/** Of the sessions of `branches`, those there still are, live or archived; `undefined` until the server said. */
export function useThere(branches: readonly OurBranch[]): ReadonlySet<SessionId> | undefined {
	const hold = useHeld(SessionsNow, {}, OPEN);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const open = held?.data.open;
	const { overlap } = useAction(held);
	const [there, setThere] = useState<ReadonlySet<SessionId>>();
	const { tries, failed, worked } = useRetry();
	const finished = branches.flatMap(({ session, state }) => (session !== null && isFinished(state) ? [session] : []));
	const asked = finished.join();
	// biome-ignore lint/correctness/useExhaustiveDependencies: `asked` is `finished` by value; `open` and `tries` ask again.
	useEffect(() => {
		if (held === undefined) return;
		let shown = true;
		void overlap((ctx) => held.plain.there({ sessions: finished }, ctx)).then((reply) => {
			if (!shown) return;
			if (reply.kind !== "done") return failed();
			worked();
			setThere(new Set(reply.value));
		});
		return () => {
			shown = false;
		};
	}, [held, asked, open, overlap, tries, failed, worked]);
	return there;
}
export const isFinished = (state: Branch["state"]) => state === "landed" || state === "closed";

/** How many agents work in `rows`' sessions, helpers and threads too: as the status bar counts them, and no read of its own. */
export const workingIn = (rows: readonly WorkspaceRow[]) =>
	rows.reduce((sum, { presence }) => {
		const busy = presence.kind === "present" ? presence.summary?.busy : undefined;
		return sum + (typeof busy === "number" ? busy : 0);
	}, 0);

/**
 * How many of `states` say that something runs for a session whose agents may rest: a test in the background, a
 * branch's setup, or its landing (checks, setup, push and the command after it). Its agents' work `workingIn` counts.
 */
export const runsIn = (states: readonly State[]) => states.filter((state) => RUNS.has(state)).length;
const RUNS: ReadonlySet<State> = new Set(["testing", "starting", "landing"]);

/** Since when a test runs in the background, by session: of those this person may open; none without `ultimate.crew`. */
export function useTesting(): Testing {
	const hold = useHeld(TestsNow, {}, SINCE);
	return hold.kind === "ready" ? hold.held.data.since : NO_TESTS;
}
export type Testing = Readonly<Record<string, EpochMs>>;
const NO_TESTS: Testing = {};

/** What a row says of its session: the lander first, then what its agent does. */
export type State =
	| "starting"
	| "submitted"
	/** Its landing, on an owner's yes that isn't this person's to give. */
	| "waiting"
	| "landing"
	/** A helper's run; its starter was told. */
	| "failed"
	/** Nobody and nothing will move it. */
	| "stuck"
	| "landed"
	| "concluded"
	| "working"
	/** At rest, until the test it runs in the background wakes it. */
	| "testing"
	/** At rest, until the branch it waits for landed or won't. */
	| "waitsFor"
	/** On this person's answer, also on their yes to its landing. */
	| "waits"
	/** On somebody else's answer. */
	| "asked"
	| "unread"
	| "idle";

/** Whose agent waits: for this person (`you`), for anybody (`all`). */
export type Asking = { readonly you: Needs; readonly all: ReadonlySet<WorkspaceId> };

/**
 * How long whoever started a branch has for one that ended its turn, in ms: they were told, and an owner is asked after
 * the same time (`PATIENCE` in `ultimate.branches`' stops.ts). Then nobody took care of it.
 */
const PATIENCE = 10 * 60_000;

/**
 * The states that something new to read shows in; any other says what goes on, and then nothing new matters yet. One that
 * waits for this person shows what it asks instead: the blue dot comes once that is answered.
 */
const AT_REST: ReadonlySet<State> = new Set(["unread", "idle", "landed", "concluded"]);
/** Whether a session in `state` has something new to read: a new answer, or one marked for this person. */
export const isUnread = (state: State, forYou: ForYou | undefined) =>
	AT_REST.has(state) && (state === "unread" || (forYou?.news ?? 0) > 0);

/** What is said of a session that does nothing: that it rests, or how its branch ended. */
export const restOf = (branch: OurBranch | undefined): State =>
	branch === undefined || !isFinished(branch.state) ? "idle" : branch.state === "landed" ? "landed" : "concluded";

/** `now`: a time to go by, a minute old at most. */
export function stateOf(row: WorkspaceRow, asking: Asking, testing: Testing, now: number, branch?: OurBranch): State {
	const needsYou = asking.you.has(row.workspace);
	if (branch?.waits) return needsYou ? "waits" : "waiting";
	if (branch?.state === "submitted" || branch?.state === "landing") return branch.state;
	const mark = row.presence.kind === "present" ? markOf(row.presence) : "idle";
	if (mark === "working") return "working";
	const { stopped = null } = branch ?? {};
	if (stopped?.kind === "failed") return "stuck";
	if (needsYou) return "waits";
	if (asking.all.has(row.workspace)) return "asked";
	if (mark === "failed") return "stuck";
	if (testing[row.workspace] !== undefined) return "testing";
	if (branch !== undefined && branch.waitsFor !== null) return "waitsFor";
	if (stopped !== null && now - stopped.at >= PATIENCE) return "stuck";
	// It could not start. One the lander refused is about to be repaired, or it stopped.
	if (branch?.state === "failed" && branch.problem !== "") return "stuck";
	return mark === "idle" ? restOf(branch) : mark;
}
