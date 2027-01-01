// What an owner's page shows of the newest load: coming, loading, loaded or failed. Kept on `globalThis`, as a load
// replaces this plugin's code in the same process: the new code goes on with it and sees the load end in Pi Roam's record.
// A restart forgets it, as nothing was loaded then.
import {
	type ApplyRecord,
	type Ctx,
	type EpochMs,
	epochNow,
	type FacetHost,
	type FollowAttach,
	type FollowObserver,
	NO_TIME,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import type { Landed } from "./checkout.ts";
import { type Reload, Reloads } from "./contract.ts";

/** The most commits told by title. */
const NAMED = 5;

type Kept = {
	/** The repository it is of: one at a time, the newest. */
	folder: string;
	/** What is told now. */
	now: Reload | null;
	/** The last load that ended: what is told again when one that was coming is called off. */
	done: Reload | null;
	/** The commit `now` brings, and when its load began. */
	to: string;
	started: number;
	/** Why Pi Roam couldn't load it, or its packages couldn't be installed: it stands until the next load. */
	refusal: string;
	/** The commit whose load @ultimate was told of: one message per load. */
	told?: string;
};
const KEPT = Symbol.for("ultimate.loader.reload.2");
const kept = globalThis as { [KEPT]?: Kept };
kept[KEPT] ??= { folder: "", now: null, done: null, to: "", started: 0, refusal: "" };
const state = kept[KEPT];

const observers = new Set<FollowObserver<unknown>>();
let ctxOf: Ctx<PiRoamPrincipal> | undefined;
const attach: FollowAttach<Reload | null> = async (observer) => {
	observers.add(observer);
	return { value: state.now, detach: () => void observers.delete(observer) };
};

/** Tells the pages `next`, if it says anything new. */
function tell(next: Reload | null) {
	const same = JSON.stringify(next) === JSON.stringify(state.now);
	// Kept even when it says nothing new: `check` knows the load it marks by this very object.
	state.now = next;
	if (same || ctxOf === undefined) return;
	for (const observer of observers)
		observer.advance({ kind: "value", value: next, ops: [["r", next]], retired: false }, ctxOf);
}

/** Whom the pages are told under: the loader's loop. */
export const telling = (ctx: Ctx<PiRoamPrincipal>) => {
	ctxOf = ctx;
};

export function serveReloads(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Reloads, (_params, _principal, _admitted, self) => ({ reload: self.follow<Reload | null>(attach) }), {
		admit: admitOwner,
	});
}

const empty = { at: NO_TIME, waits: "", failed: [], lines: "" };
/** No step under way. */
const still = { step: "", done: -1 } as const;

/** Commit `to` of `folder` landed and waits to be loaded, for `waits`; `landed` since what runs, newest first. */
export async function coming(
	folder: string,
	to: string,
	landed: () => Promise<{ readonly commits: readonly Landed[]; readonly plugins: readonly string[] }>,
	waits: string,
): Promise<void> {
	if (state.now?.state === "loading" && state.folder === folder) return;
	const was = state.folder === folder && state.now?.state === "coming" ? state.now : undefined;
	if (was !== undefined && state.to === to) return tell({ ...was, waits, ...still });
	const { commits, plugins } = await landed();
	Object.assign(state, { folder, to, refusal: "" });
	const named = commits.slice(0, NAMED).map(({ commit, title }) => ({ commit, title }));
	const since = was?.since ?? epochNow();
	tell({
		state: "coming",
		since,
		commits: named,
		count: commits.length,
		plugins: [...plugins],
		...empty,
		...still,
		waits,
	});
}

/** What was coming in `folder` is called off: nothing of it is to be loaded. */
export function calledOff(folder: string) {
	if (state.folder === folder && state.now?.state === "coming") tell(state.done);
}

/** The load of what was coming begins now. */
export function loading(folder: string) {
	if (state.folder !== folder || state.now === null || state.now.state !== "coming") return;
	state.started = Date.now();
	tell({ ...state.now, state: "loading", waits: "", step: "apply", done: -1 });
}

/**
 * What is coming in `folder` gets ready to load: `step`, `done` of it from 0 to 1 (`undefined`: nobody can say). Told in
 * whole percents, so a copy's many steps tell the pages a hundred times at most.
 */
export function preparing(folder: string, step: "packages" | "copy", done?: number) {
	if (state.folder !== folder || state.now?.state !== "coming") return;
	tell({ ...state.now, step, done: done === undefined ? -1 : Math.floor(done * 100) });
}

/** The load ended at `at`; `lines`: it failed, so. */
function ended(at: EpochMs, lines = "") {
	const now = state.now!;
	const done: Reload = {
		...now,
		state: lines === "" ? "loaded" : "failed",
		at,
		waits: "",
		lines,
		failed: [],
		...still,
	};
	state.done = done;
	tell(done);
}

/** The commits the load of `folder` that brought `to` loaded, newest first, of `count`; none: that load isn't the last that ended. */
export function landingsOf(folder: string, to: string) {
	const { done } = state;
	if (state.folder !== folder || state.to !== to || done === null || state.now !== done) return undefined;
	return { commits: done.commits, count: done.count };
}

/** Whether @ultimate is yet to hear of the load that brought `to` to `folder`; from now on it has. */
export function firstWord(folder: string, to: string): boolean {
	if (landingsOf(folder, to) === undefined || state.told === to) return false;
	state.told = to;
	return true;
}

/** The load in `folder` could not be done at all, for `lines`. */
export function refused(folder: string, lines: string) {
	if (state.folder !== folder || state.now === null || state.now.state === "loaded") return;
	state.refusal = lines;
	ended(epochNow(), lines);
}

/**
 * Looks at the load of `folder` with Pi Roam's records: it ended once an apply settled after it began. What fails now of
 * its plugins (`failed`, why in `lines`) marks it failed, until that is gone.
 */
export function check(
	folder: string,
	lastApply: ApplyRecord | null,
	failing: { readonly failed: readonly string[]; readonly lines: string },
) {
	// Nothing loaded since the start, and something of what started fails: the start counts as the load.
	if (state.now === null && failing.lines !== "") {
		const at = (epochNow() - Math.round(process.uptime() * 1_000)) as EpochMs;
		const start: Reload = { state: "loaded", since: at, commits: [], count: 0, plugins: [], ...empty, ...still, at };
		Object.assign(state, { folder, done: start, now: start });
	}
	const { now } = state;
	if (state.folder !== folder || now === null) return;
	if (now.state === "loading" && lastApply !== null && lastApply.appliedAt >= state.started)
		ended(lastApply.appliedAt);
	const done = state.now;
	if (done === null || done.state === "coming" || done.state === "loading" || state.done !== done) return;
	const lines = [state.refusal, failing.lines].filter((each) => each !== "").join("\n");
	const next: Reload = { ...done, state: lines === "" ? "loaded" : "failed", failed: [...failing.failed], lines };
	state.done = next;
	tell(next);
}

/** What is coming in `folder` waits for `waits` now. */
export function waiting(folder: string, waits: string) {
	if (state.folder === folder && state.now?.state === "coming") tell({ ...state.now, waits, ...still });
}
