// What git and the disk say of the checkout plugins run from.
import { join } from "node:path";
import { answer, git } from "../shared/git.ts";
import { needsInstall } from "./packages.ts";

/** What `paths` have that isn't committed; empty: nothing. Without the index's lock, which a lander's merge would run into. */
export const uncommitted = (folder: string, paths: readonly string[]) =>
	git(folder, ["--no-optional-locks", "status", "--porcelain", "--", ...paths]);

/** The folders among `tops` whose packages aren't what their lock file asks for. */
export const lacking = async (tops: readonly string[]) => {
	const all = await Promise.all(tops.map(async (top) => ((await needsInstall(top)) ? [top] : [])));
	return all.flat();
};

/** The files in `tops` that say which packages are installed there. */
export const locksOf = (tops: readonly string[]) =>
	tops.flatMap((top) => [join(top, "package.json"), join(top, "package-lock.json")]);

/** The files in `roots` that differ between two commits, from their root on; `undefined` when git doesn't know the first. */
export async function changedIn(roots: readonly string[], from: string, to: string) {
	const changed: string[] = [];
	for (const root of roots) {
		const args = ["diff", "--name-only", "--no-renames", "--relative", from, to, "--", "."];
		const out = await answer(root, args);
		if (out === undefined) return undefined;
		changed.push(...out.split("\n").filter((path) => path !== ""));
	}
	return changed;
}

/** A commit on the target: a landing, or one made there. */
export type Landed = { readonly commit: string; readonly title: string };

/** What came to the target after commit `from` (from the beginning without one), up to `to`, and touches `paths`, newest first. */
export async function landedIn(folder: string, from: string | undefined, to: string, paths: readonly string[]) {
	const range = from === undefined ? to : `${from}..${to}`;
	const args = ["log", "--first-parent", "--format=%h %s", "--abbrev=7", range, "--", ...paths];
	const lines = (await git(folder, args)).split("\n").filter((line) => line !== "");
	return lines.map((line): Landed => {
		const at = line.indexOf(" ");
		return { commit: line.slice(0, at), title: line.slice(at + 1) };
	});
}

/** Whether git has commit `id`: one landed over by force may be gone. */
export const hasCommit = async (folder: string, id: string) =>
	(await answer(folder, ["rev-parse", "--verify", "--quiet", `${id}^{commit}`])) !== undefined;

/** The commit before `commit`; none before a repository's first one, or where a shallow clone ends. */
export const parentOf = (folder: string, commit: string) =>
	answer(folder, ["rev-parse", "--verify", "--quiet", `${commit}^`]);

/** When branch `target` came to where it is, in ms, by git's own record; now, where git keeps none. */
export async function movedAt(folder: string, target: string): Promise<number> {
	const args = ["log", "--walk-reflogs", "--max-count=1", "--date=unix", "--format=%gd", `refs/heads/${target}`];
	const [, seconds] = /\{(\d+)\}$/.exec((await answer(folder, args)) ?? "") ?? [];
	return seconds === undefined ? Date.now() : Number(seconds) * 1_000;
}
