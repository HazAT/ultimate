// What @ultimate is told, as a run of its starts, of what landed and doesn't run yet. Everybody who reads its session reads
// it: no paths, and nothing of a landing whose branch is closed to somebody.
import { unnamedLanding } from "../branches/contract.ts";
import type { Landed } from "./checkout.ts";
import type { ObjectFailure } from "./objects.ts";

/** What a load waits for, as the end of "Waits for". */
export const WAITS = {
	next: "the loader's next look, within seconds",
	load: "the load under way now",
	branch: "the target branch to be checked out again in the repository's folder",
	uncommitted: "uncommitted changes in the checkout to be committed or undone",
	elsewhere: "other plugins of this Pi that were edited, failed to build or lack their packages",
	packages: "its npm packages, which could not be installed: tried again with the next commit or start of the Pi",
	copy: "a copy of the stored data, which failed: tried again every minute",
	rest: "the load under way to reach every plugin and session; else it is repeated by itself after 3 minutes",
	apply: "Apply on the Plugins page or the next commit: the load was repeated and still didn't reach everything",
};

/** The most commits a line names. */
const NAMED = 5;

/** `all`, those that landed on `target`, by title and hash, and `older` ones not in it. */
export function namesOf(all: readonly Landed[], target: string, older = 0): string {
	const open = all.filter(({ title }) => title !== unnamedLanding(target));
	const named = open.slice(0, NAMED).map(({ commit, title }) => `"${title}" ${commit}`);
	const more = Math.max(open.length - NAMED, 0) + older;
	if (more > 0) named.push(`${more} older ones`);
	const closed = all.length - open.length;
	if (closed > 0) named.push(`${closed} from private branches, not to be named here`);
	return named.join("; ");
}

/**
 * The line on what landed on `target`: `waiting` for `why`, and `failed` because `plugins` fail to load or don't answer,
 * or have `objects` that failed to start. None: all runs.
 */
export function waitingLines(
	target: string,
	waiting: readonly Landed[],
	why: string,
	failed: readonly Landed[],
	plugins: readonly string[],
	objects: readonly ObjectFailure[] = [],
): string[] {
	const said: string[] = [];
	if (waiting.length > 0) said.push(`Landed but not loaded yet: ${namesOf(waiting, target)}. Waits for ${why}.`);
	if (failed.length > 0)
		said.push(
			`Landed but not running: ${namesOf(failed, target)}. To repair, as they fail to load or do not answer: ${plugins.join(", ")}.`,
		);
	if (objects.length > 0)
		said.push(
			`Loaded but failing to start, so that what uses them fails: ${objects.map(({ object, where, error }) => `${object} (${where === "server" ? "on the server" : "in sessions"}: ${error.slice(0, 200)})`).join("; ")}. Have it repaired.`,
		);
	return said.length === 0 ? [] : [said.join(" ")];
}
