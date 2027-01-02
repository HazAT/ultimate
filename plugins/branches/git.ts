import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { commitOf, git, refOf, run, tipOf } from "../shared/git.ts";
import { removeScratch } from "../shared/scratch.ts";
import type { FilesAsked, LandedFile } from "./contract.server.ts";

/** Refuses a branch name git doesn't take, and one that names no branch in `cwd`. */
export async function checkBranch(cwd: string, branch: string): Promise<void> {
	if ((await run(cwd, ["check-ref-format", refOf(branch)])).code !== 0) throw new Error(`${branch} is no branch name`);
	await tipOf(cwd, branch);
}

/** Whether `commit` is in branch `branch`. */
export async function isIn(cwd: string, commit: string, branch: string, signal?: AbortSignal): Promise<boolean> {
	const { code, err } = await run(cwd, ["merge-base", "--is-ancestor", commit, refOf(branch)], signal);
	if (code > 1 || code < 0) throw new Error(`git merge-base failed: ${err}`);
	return code === 0;
}

/** What `landed` brought to its branch: the newest `most` commits and how many there are, files and lines. */
export async function broughtBy(cwd: string, landed: string, most: number) {
	const [, onto, merged] = (await git(cwd, ["rev-list", "--parents", "-n", "1", landed])).split(" ");
	// No merge: from before every landing was one, so only that commit is known.
	const range = merged === undefined ? ["-n", "1", landed] : [`${onto}..${merged}`];
	const lines = (await git(cwd, ["log", "--no-merges", "--format=%h %s", ...range])).split("\n").filter(Boolean);
	return {
		commits: lines.slice(0, most).map((line) => {
			const at = line.indexOf(" ");
			return { sha: line.slice(0, at), subject: line.slice(at + 1) };
		}),
		count: lines.length,
		...((await changedBy(cwd, [landed])).get(landed) ?? { files: 0, added: 0, removed: 0 }),
	};
}

export type Changed = { readonly files: number; readonly added: number; readonly removed: number };

/** What each of `commits` changed of its first parent, in one look; one that isn't there any more is left out. */
export async function changedBy(
	cwd: string,
	commits: readonly string[],
	signal?: AbortSignal,
): Promise<Map<string, Changed>> {
	const which = ["--no-walk=unsorted", "--ignore-missing", "--diff-merges=first-parent"];
	const args = ["log", ...which, "--shortstat", "--format=commit %H", ...commits, "--"];
	const changed = new Map<string, Changed>();
	if (commits.length === 0) return changed;
	for (const said of (await git(cwd, args, signal)).split(/^commit /m).slice(1)) {
		const number = (what: RegExp) => Number(what.exec(said)?.[1] ?? 0);
		changed.set(said.split("\n")[0]!, {
			files: number(/(\d+) files? changed/),
			added: number(/(\d+) insertion/),
			removed: number(/(\d+) deletion/),
		});
	}
	return changed;
}

/** Removes the worktree at `path`, one of the plugin's own, whatever state a crash left it in, and its scratch folder. */
export async function removeWorktree(repository: string, path: string, signal?: AbortSignal): Promise<void> {
	// Fails for one git doesn't know (any more); its folder goes either way.
	if (existsSync(repository)) await run(repository, ["worktree", "remove", "--force", "--force", path], signal);
	await rm(path, { recursive: true, force: true });
	await removeScratch(path);
}

/** Has branch `branch` be at `commit` if it is still at `before` (empty: not there); answers whether it was. */
export async function moveBranch(
	repository: string,
	branch: string,
	{ commit, before }: { commit: string; before: string },
): Promise<boolean> {
	const args = ["update-ref", refOf(branch), commit, before || "0".repeat(commit.length)];
	const { code, err } = await run(repository, args);
	if (code === 0) return true;
	if ((await commitOf(repository, refOf(branch))) !== before) return false;
	throw new Error(`the git branch ${branch} could not be moved: ${err}`);
}

/** Deletes branch `branch` if it is still at `commit`; one that is gone is left. */
export async function dropBranch(repository: string, branch: string, commit: string): Promise<void> {
	const { code, err } = await run(repository, ["update-ref", "-d", refOf(branch), commit]);
	if (code !== 0 && (await commitOf(repository, refOf(branch))) !== "")
		throw new Error(`the git branch ${branch} could not be deleted: ${err}`);
}

/**
 * The files right in `folder` of `commit` whose names end with `suffix`, by name and at most `max` of them, each with its
 * text or, where that can't be read as one of at most `bytes`, why not; `more`: how many are left out.
 */
export async function filesAt(
	repository: string,
	{ commit, folder, suffix, max, bytes }: { commit: string } & Omit<FilesAsked, "known">,
	signal: AbortSignal,
): Promise<{ readonly files: LandedFile[]; readonly more: number }> {
	const listed = await git(repository, ["ls-tree", "-z", "-l", "--full-tree", commit, "--", `${folder}/`], signal);
	const found = listed.split("\0").flatMap((line) => {
		const [, mode = "", object = "", size = "", path = ""] = /^(\d+) \w+ (\w+) +(\S+)\t(.*)$/s.exec(line) ?? [];
		return path.endsWith(suffix) ? [{ mode, object, size, name: path.slice(folder.length + 1) }] : [];
	});
	const files: LandedFile[] = [];
	for (const { mode, object, size, name } of found.slice(0, max)) {
		// A symbolic link's content is a path, a submodule's is not here.
		if (!mode.startsWith("100")) files.push({ name, text: "", why: "kind" });
		else if (Number(size) > bytes) files.push({ name, text: "", why: "size" });
		else {
			const text = await git(repository, ["cat-file", "blob", object], signal);
			files.push(/[\0\ufffd]/.test(text) ? { name, text: "", why: "text" } : { name, text, why: "" });
		}
	}
	return { files, more: Math.max(0, found.length - max) };
}

/** Runs `work` with the path of a file of its own, gone afterwards. */
async function withFile<T>(work: (file: string) => Promise<T>): Promise<T> {
	const folder = await mkdtemp(join(tmpdir(), "ultimate-branches-"));
	try {
		return await work(join(folder, "bundle"));
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}

/** `revisions` of `repository` as a git bundle. */
export function bundleOf(repository: string, revisions: readonly string[]): Promise<Uint8Array> {
	return withFile(async (file) => {
		await git(repository, ["bundle", "create", "--quiet", file, ...revisions]);
		return readFile(file);
	});
}

/** Where somebody has branch `branch` of `repository` checked out, or rebases it; empty when nobody does. */
export async function heldBy(repository: string, branch: string): Promise<string> {
	const checkout = await checkoutOf(repository, branch);
	if (checkout !== undefined) return checkout;
	// A rebase shows as no branch there. A fetch of the branch onto itself, only tried, is refused for it (since git 2.36).
	const only = ["--dry-run", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules"];
	const args = ["-c", "protocol.file.allow=always", "fetch", ...only, ".", `+${refOf(branch)}:${refOf(branch)}`];
	const { code, err } = await run(repository, args);
	if (code === 0) return "";
	const [, where] = /refusing to fetch into .* checked out at '(.*)'/.exec(err) ?? [];
	if (where === undefined) throw new Error(`git can't say whether ${branch} is checked out: ${err}`);
	return where;
}

/** How long taking a bundle may take, in ms. */
const TAKE = 15 * 60_000;

/**
 * Takes the commits of bundle `bytes`, which has branch `branch` and nothing else, into `repository`, each object checked
 * by git; the branch's commit. No ref here changes.
 */
export function takeBundle(repository: string, bytes: Uint8Array, branch: string): Promise<string> {
	const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
	// Git's header ends with the first empty line. Told so by a filter, git lets objects be missing in a repository that is a
	// partial clone itself.
	const header = buffer.subarray(0, buffer.indexOf("\n\n") + 1).toString("latin1");
	if (/^@filter/m.test(header)) throw new Error("the bundle leaves out objects");
	return withFile(async (file) => {
		await writeFile(file, bytes);
		// Of a branch named twice, git would check one commit and could name the other.
		const heads = (await git(repository, ["bundle", "list-heads", file])).split("\n");
		const [commit = "", ref] = heads[0]!.split(" ");
		if (heads.length !== 1 || ref !== refOf(branch)) throw new Error("the bundle has other branches than its own");
		const only = ["--no-tags", "--no-prune", "--no-write-fetch-head", "--no-recurse-submodules"];
		const checked = ["-c", "fetch.fsckObjects=true", "-c", "protocol.file.allow=always"];
		await git(repository, [...checked, "fetch", "--quiet", ...only, file, refOf(branch)], AbortSignal.timeout(TAKE));
		return commit;
	});
}

/** Refuses a remote the repository doesn't have. */
export async function checkRemote(cwd: string, remote: string): Promise<void> {
	if ((await git(cwd, ["remote"])).split("\n").includes(remote)) return;
	throw new Error(`there is no remote ${remote} in ${cwd}`);
}

/** Refuses a prefix that makes no branch names. */
export async function checkPrefix(cwd: string, prefix: string): Promise<void> {
	if ((await run(cwd, ["check-ref-format", refOf(`${prefix}a`)])).code !== 0)
		throw new Error(`no branch name can start with ${prefix}`);
}

/** The most changed files a request names. */
const FILES = 300;

/** What `commit` changes since it left branch `target`: the files by git's order, the first `FILES` of them. */
export async function changesOf(
	repository: string,
	{ commit, target }: { commit: string; target: string },
	signal: AbortSignal,
): Promise<{
	readonly base: string;
	readonly files: readonly { readonly path: string; readonly added: number; readonly removed: number }[];
	readonly count: number;
	readonly added: number;
	readonly removed: number;
}> {
	const base = await git(repository, ["merge-base", commit, refOf(target)], signal);
	const args = ["diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", base, commit, "--"];
	const files = (await git(repository, args, signal))
		.split("\0")
		.filter((entry) => entry !== "")
		.map((entry) => {
			const [added = "", removed = "", ...path] = entry.split("\t");
			// A binary file has no lines.
			const lines = (count: string) => (count === "-" ? -1 : Number(count));
			return { path: path.join("\t"), added: lines(added), removed: lines(removed) };
		});
	const sum = (of: "added" | "removed") => files.reduce((all, file) => all + Math.max(0, file[of]), 0);
	return { base, files: files.slice(0, FILES), count: files.length, added: sum("added"), removed: sum("removed") };
}

/** How long a push may take, in ms. */
const PUSH = 2 * 60_000;

/** Pushes `commit` to `remote`'s branch `target`, never forced; answers why it failed, empty when it is there. */
export async function push(
	repository: string,
	{ remote, commit, target }: { remote: string; commit: string; target: string },
	signal: AbortSignal,
): Promise<string> {
	try {
		const either = AbortSignal.any([signal, AbortSignal.timeout(PUSH)]);
		const args = ["push", "--no-follow-tags", "--", remote, `${commit}:${refOf(target)}`];
		const { code, out, err } = await run(repository, args, either);
		if (code === 0) return "";
		// Another lander of this repository may have pushed its later landing first, which has this one in it.
		// Asked where it was pushed to: that may be another address than fetches use, and several.
		const { out: addresses } = await run(repository, ["remote", "get-url", "--push", "--all", remote], either);
		let there = addresses !== "";
		for (const address of addresses.split("\n")) {
			const [tip] = (await run(repository, ["ls-remote", "--", address, refOf(target)], either)).out.split("\t");
			there &&= !!tip && (await run(repository, ["merge-base", "--is-ancestor", commit, tip], either)).code === 0;
		}
		if (there) return "";
		// The remote's address may carry a password.
		return (err || out || `exit ${code}`).replace(/:\/\/[^/\s@]+@/g, "://");
	} catch (error) {
		signal.throwIfAborted();
		return error instanceof Error && error.name === "TimeoutError" ? "stopped after two minutes" : String(error);
	}
}

/** Adds a worktree at `path` on `commit`: on new branch `branch`, or detached. */
export async function addWorktree(
	repository: string,
	{ path, commit, branch }: { path: string; commit: string; branch?: string },
	signal?: AbortSignal,
): Promise<void> {
	await mkdir(dirname(path), { recursive: true, mode: 0o700 });
	const on = branch === undefined ? ["--detach"] : ["--no-track", "-b", branch];
	await git(repository, ["worktree", "add", "--quiet", ...on, path, commit], signal);
}

/**
 * Merges `commit` into worktree `cwd`, always as a merge commit with `message`; answers the files in conflict (the merge
 * undone), none when it merged. A person's settings neither add to the message nor take lines from it.
 */
export async function mergeInto(
	cwd: string,
	commit: string,
	message: string,
	signal: AbortSignal,
): Promise<readonly string[]> {
	const own = ["--no-ff", "--commit", "--no-squash", "--no-log", "--no-signoff", "--no-edit", "--cleanup=whitespace"];
	const { code, out, err } = await run(cwd, ["merge", "--quiet", ...own, "-m", message, commit], signal);
	if (code === 0) return [];
	const files = await git(cwd, ["diff", "--name-only", "--diff-filter=U"], signal);
	if (files === "") throw new Error(`merging ${commit.slice(0, 7)} failed: ${err || out}`);
	await git(cwd, ["merge", "--abort"], signal);
	return files.split("\n");
}

/**
 * Moves branch `target` forward to `commit`, the HEAD of worktree `integration`. Where the target is checked out, git
 * moves it there with its files, refusing before it touches anything when a local change, an untracked or an ignored
 * file would be overwritten; elsewhere a local fetch moves it, which takes only a fast-forward and refuses a branch
 * some worktree is rebasing. No signal ends either: cut off, it could leave a checkout half updated.
 */
export async function fastForward(
	repository: string,
	{ integration, commit, target }: { integration: string; commit: string; target: string },
): Promise<{ readonly moved: true } | { readonly moved: false; readonly reason: string }> {
	for (let tries = 1; ; tries++) {
		const checkout = await checkoutOf(repository, target);
		const { code, out, err } =
			checkout === undefined
				? await run(integration, [
						"fetch",
						"--quiet",
						"--no-tags",
						"--no-prune",
						"--no-write-fetch-head",
						"--no-recurse-submodules",
						".",
						`HEAD:${refOf(target)}`,
					])
				: await run(checkout, ["merge", "--quiet", "--ff-only", "--no-autostash", "--no-overwrite-ignore", commit]);
		if (code === 0) return { moved: true };
		const said = err || out;
		// Another git holds the checkout or the branch for a moment (a person's, or one a crashed server left finishing).
		if (/\.lock'?: File exists/.test(said) && tries < 10) {
			await sleep(500);
			continue;
		}
		// Without the folder: the branch's session reads this. The checkout may be any worktree of the owner's.
		const where = checkout === undefined ? "" : " where it is checked out";
		return {
			moved: false,
			reason: `${target} could not be moved${where}:\n${checkout ? said.replaceAll(checkout, "<checkout>") : said}`,
		};
	}
}

/** The worktree `branch` is checked out in, if any. */
async function checkoutOf(repository: string, branch: string): Promise<string | undefined> {
	return (await worktreesOf(repository)).find((tree) => tree.branch === refOf(branch))?.path;
}

type Worktree = { readonly path: string; readonly head: string; readonly branch: string; readonly locked: boolean };

export async function worktreesOf(repository: string): Promise<readonly Worktree[]> {
	const listed = await git(repository, ["worktree", "list", "--porcelain", "-z"]);
	return listed.split("\0\0").map((entry) => {
		const lines = entry.split("\0");
		const of = (name: string) => lines.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1) ?? "";
		return {
			path: of("worktree"),
			// All zeros once its git branch is gone.
			head: of("HEAD").replace(/^0+$/, ""),
			branch: of("branch"),
			locked: lines.some((line) => /^locked( |$)/.test(line)),
		};
	});
}
