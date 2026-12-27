// What git says of a folder that code runs from. Without git, or where the folder isn't in a repository, nothing.
import { statSync } from "node:fs";
import { answer } from "../shared/git.ts";
import type { Code, Commit } from "./contract.ts";

/** The most commits named one by one. */
const NAMED = 5;
/** What a release of Ultimate is called: its number, which the first ones had not, and the commit it was made of (`scripts/release`). */
const RELEASE = /^Ultimate (?:(\d+\.\d+\.\d+) )?as of ([0-9a-f]{7,40})$/;

/**
 * Git's answer; empty when it has none. Any other failure, as a broken config, throws. Without the index's lock, which
 * somebody's own command would run into.
 */
export const asked = async (folder: string, args: readonly string[]) =>
	(await answer(folder, ["--no-optional-locks", ...args])) ?? "";

/** The commit `folder` is at; empty: it is in no repository, or in one that doesn't hold it, as a home folder's. */
export const headOf = async (folder: string) =>
	(await asked(folder, ["rev-parse", "--verify", "--quiet", "HEAD:./"])) === ""
		? ""
		: asked(folder, ["rev-parse", "--verify", "--quiet", "HEAD"]);

/** How many files in `folder` aren't as committed. */
export const uncommittedIn = async (folder: string) =>
	(await asked(folder, ["status", "--porcelain", "--", "."])).split("\n").filter((line) => line !== "").length;

/**
 * The commit `folder` was at at `time`, in ms, by git's own record. Where git keeps none: the present one, if nobody
 * moved the folder since. Empty: nobody can say.
 */
export async function commitAt(folder: string, time: number): Promise<string> {
	const moves = await asked(folder, ["log", "--walk-reflogs", "--date=unix", "--format=%H %gd", "-100", "HEAD"]);
	if (moves !== "") {
		const before = moves.split("\n").find((line) => Number(/\{(\d+)\}$/.exec(line)?.[1]) * 1_000 <= time);
		return before?.split(" ")[0] ?? "";
	}
	const file = await asked(folder, ["rev-parse", "--path-format=absolute", "--git-path", "HEAD"]);
	return file !== "" && statSync(file).mtimeMs <= time ? headOf(folder) : "";
}

/** The commits that `args` of `git log` name, newest first. */
async function log(folder: string, args: readonly string[]): Promise<Commit[]> {
	const lines = (await asked(folder, ["log", "--format=%H %ct %s", ...args])).split("\n");
	return lines.flatMap((line) => {
		const [, id, seconds, title] = /^(\S+) (\d+) (.*)$/.exec(line) ?? [];
		return id === undefined ? [] : [{ id, title: title!, at: (Number(seconds) * 1_000) as Commit["at"] }];
	});
}

export const commitOf = async (folder: string, id: string) => (await log(folder, ["-1", id, "--"]))[0] ?? null;

/** What came after commit `from` up to `to`, along the branch itself: a merge is one. */
export async function between(folder: string, from: string, to: string) {
	const range = [`${from}..${to}`, "--"];
	const count = Number(await asked(folder, ["rev-list", "--first-parent", "--count", ...range]));
	return { count, commits: count === 0 ? [] : await log(folder, ["--first-parent", `-${NAMED}`, ...range]) };
}

/** A release of Ultimate's number and the commit it was made of; both empty: `commit` is none. */
export function releaseOf(commit: Commit | null) {
	const [, number = "", madeOf = ""] = RELEASE.exec(commit?.title ?? "") ?? [];
	return { number, madeOf };
}

/**
 * Commit `id` of a checkout of Pi Roam: the one of its `main` it stands on, and what was put on top. `version`: what
 * it calls itself.
 */
export async function codeAt(folder: string, id: string, version: string): Promise<Code> {
	const refs = async (pattern: string) =>
		(await asked(folder, ["for-each-ref", "--format=%(refname)", pattern])).split("\n").filter((ref) => ref !== "");
	const remote = await refs("refs/remotes/*/main");
	const bases = await Promise.all(
		// Somebody's own `main` may have their commits: only where no other is known.
		(remote.length > 0 ? remote : await refs("refs/heads/main")).map(async (ref) => {
			const base = await asked(folder, ["merge-base", id, ref]);
			return base === ""
				? []
				: [{ base, count: Number(await asked(folder, ["rev-list", "--count", `${base}..${id}`])) }];
		}),
	);
	const [found] = bases.flat().toSorted((a, b) => a.count - b.count);
	const { base, count } = found ?? { base: id, count: 0 };
	const told = await asked(folder, ["describe", "--tags", "--long", "--match", "v[0-9]*", base]);
	const [, tag = "", after = "0"] = /^(.+)-(\d+)-g[0-9a-f]+$/.exec(told) ?? [];
	return {
		version,
		build: "",
		main: found !== undefined,
		commit: await commitOf(folder, base),
		tag,
		after: Number(after),
		patched: count > 0,
		patches: count === 0 ? [] : await log(folder, [`-${NAMED}`, `${base}..${id}`, "--"]),
		patchCount: count,
	};
}

/** What Pi Roam called itself at commit `id`; empty: not known. */
export async function versionAt(folder: string, id: string): Promise<string> {
	const text = await asked(folder, ["show", `${id}:./package.json`]);
	return text === "" ? "" : String(JSON.parse(text).version);
}
