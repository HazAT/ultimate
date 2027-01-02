// What would be lost with a finished branch's worktree and git branch, and their removal once that is nothing, or a person
// discarded exactly that.
import { createHash, type Hash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { lstat, readdir, readFile, readlink, rename, rm } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { ignoring, isMissing } from "../shared/errors.ts";
import { commitOf, git, refOf, run, tipOf } from "../shared/git.ts";
import { removeScratch } from "../shared/scratch.ts";
import { dropBranch, heldBy, worktreesOf } from "./git.ts";

/** What a branch's worktree and git branch hold. */
export type Holds = {
	/** The commit its git branch is at; empty when that is gone. */
	readonly tip: string;
	/** Why neither may be deleted; empty when everything is on the target. */
	readonly reason: string;
	/** Names exactly the work `reason` tells of; empty when a person can't discard it either. */
	readonly work: string;
};

/** The most commits or files a reason names. */
const NAMED = 10;

/**
 * What would be lost with the worktree at `path` and branch `branch`: commits that aren't on `target`, uncommitted
 * changes, untracked files and the work of git repositories inside it. Other ignored files don't count. `target` is the branch it landed
 * on, `aim` the one landings go to now.
 */
export async function holdsOf(
	repository: string,
	{ path, branch, target, aim }: { path: string; branch: string; target: string; aim: string },
): Promise<Holds> {
	const tip = await commitOf(repository, refOf(branch));
	const keep = (reason: string): Holds => ({ tip, reason, work: "" });
	// Compared with itself, it would hold nothing.
	if (branch === target || branch === aim) return keep(`its git branch ${branch} is the target branch`);
	const listed = await worktreesOf(repository);
	const elsewhere = listed.find((tree) => tree.branch === refOf(branch) && tree.path !== path);
	if (elsewhere !== undefined) return keep(`its git branch ${branch} is checked out in ${elsewhere.path}`);
	// Being rebased there, it is no worktree's branch in that list.
	const held = tip && (await heldBy(repository, branch));
	if (held !== "" && held !== path) return keep(`its git branch ${branch} is being rebased in ${held}`);
	const registered = listed.find((tree) => tree.path === path);
	if (registered?.locked) return keep(`its worktree ${path} is locked (git worktree lock)`);
	let head = registered?.head ?? "";
	let dirty = "";
	const own = await ownFolderOf(repository, path);
	const there = existsSync(path);
	if (there) {
		const top = registered === undefined ? "" : (await run(path, ["rev-parse", "--show-toplevel"])).out;
		if (top !== path) return keep(`the folder ${path} is no worktree of ${repository} any more`);
		head = await git(path, ["rev-parse", "HEAD"]);
		dirty = await git(path, ["status", "--porcelain", "--ignore-submodules=none"]);
	}
	const nested = await nestedWork(there ? path : "", own);
	const commits = [...new Set([tip, head])].filter((commit) => commit !== "");
	await tipOf(repository, target);
	const unlanded =
		commits.length === 0
			? ""
			: await git(repository, ["log", "--format=%h %s", ...commits, "--not", refOf(target), "--"]);
	const reason = keepAt(target, unlanded, dirty, nested.map(({ why }) => why).join("\n"));
	if (reason === "") return { tip, reason, work: "" };
	const content = await contentOf(there ? path : "", own, nested);
	const work = createHash("sha256")
		.update(JSON.stringify([tip, head, dirty, content]))
		.digest("hex")
		.slice(0, 16);
	return { tip, reason, work };
}

/** Why a branch with this left over is kept; empty when nothing is. */
export function keepAt(target: string, unlanded: string, dirty: string, nested: string, more = ""): string {
	const parts = [
		unlanded === "" ? "" : `commits that aren't on ${target}:\n${firstOf(unlanded)}`,
		dirty === "" ? "" : `changes that aren't committed:\n${firstOf(dirty)}`,
		nested === "" ? "" : `git repositories inside with work on none of their remotes:\n${firstOf(nested)}`,
		more,
	].filter((part) => part !== "");
	return parts.length === 0 ? "" : `it has ${parts.join("\nand ")}`;
}

export function firstOf(lines: string): string {
	const all = lines.split("\n");
	const more = all.length - NAMED;
	return [...all.slice(0, NAMED), ...(more > 0 ? [`… and ${more} more`] : [])].join("\n");
}

/** Git's own folder for the worktree at `path`, there also once `path` is gone; empty when git knows none. */
async function ownFolderOf(repository: string, path: string): Promise<string> {
	const all = join(await git(repository, ["rev-parse", "--path-format=absolute", "--git-common-dir"]), "worktrees");
	if (!existsSync(all)) return "";
	for (const name of await readdir(all)) {
		const pointer = (await readFile(join(all, name, "gitdir"), "utf8").catch(ignoring(isMissing))) ?? "";
		if (pointer !== "" && resolve(all, name, pointer.trim()) === join(path, ".git")) return join(all, name);
	}
	return "";
}

/** A repository inside a worktree with work only it holds, or that can't be read. */
type Nested = { readonly path: string; readonly why: string };

/**
 * The repositories in worktree `cwd` (empty: gone), in ignored folders too, and those git keeps in `own` for submodules,
 * also removed ones, that have commits on none of their remotes or uncommitted changes.
 */
async function nestedWork(cwd: string, own: string): Promise<readonly Nested[]> {
	const checkouts: string[] = [];
	const bare: string[] = [];
	if (cwd !== "") await findRepositories(cwd, checkouts, bare);
	if (own !== "" && existsSync(join(own, "modules"))) await findRepositories(join(own, "modules"), checkouts, bare);
	const found: Nested[] = [];
	const seen = new Set<string>();
	const look = async (path: string, workOf: () => Promise<string>) => {
		const name =
			cwd !== "" && path.startsWith(join(cwd, "/")) ? relative(cwd, path) : `submodule ${relative(own, path)}`;
		try {
			const work = await workOf();
			if (work !== "") found.push({ path, why: `${name}: ${work.split("\n")[0]}` });
		} catch (error) {
			found.push({
				path,
				why: `${name}: can't be read (${String(error instanceof Error ? error.message : error).split("\n")[0]})`,
			});
		}
	};
	for (const path of checkouts)
		if (path !== cwd)
			await look(path, async () => {
				// Git takes a broken one for a folder of the repository around it.
				if ((await git(path, ["rev-parse", "--show-toplevel"])) !== path) throw new Error("no repository");
				const folder = await git(path, ["rev-parse", "--absolute-git-dir"]);
				seen.add(folder);
				const dirty = await git(path, ["status", "--porcelain", "--ignore-submodules=none"]);
				return dirty === "" ? ownCommits(folder) : `not committed: ${dirty}`;
			});
	// Its own repository removed, git sees neither the files in such a folder nor that they are missing.
	const staged = cwd === "" ? "" : await git(cwd, ["ls-files", "--stage", "-z"]);
	for (const entry of staged.split("\0")) {
		if (!entry.startsWith("160000 ")) continue;
		const path = join(cwd, entry.slice(entry.indexOf("\t") + 1));
		if (checkouts.includes(path) || !existsSync(path)) continue;
		await look(path, async () =>
			(await readdir(path)).length === 0 ? "" : "files that git takes for a submodule's",
		);
	}
	for (const path of bare) if (!seen.has(path)) await look(path, () => ownCommits(path));
	return found;
}

/** Adds the checkouts (a `.git` inside) and git folders in `folder` to the lists; symbolic links are not followed. */
async function findRepositories(folder: string, checkouts: string[], bare: string[]): Promise<void> {
	const entries = await readdir(folder, { withFileTypes: true });
	const has = (name: string) => entries.some((entry) => entry.name === name);
	if (has(".git")) checkouts.push(folder);
	const isGitFolder = has("HEAD") && has("objects") && has("refs");
	if (isGitFolder) bare.push(folder);
	// Of a git folder only its submodules' repositories.
	for (const entry of entries)
		if (entry.isDirectory() && (!isGitFolder || entry.name === "modules"))
			await findRepositories(join(folder, entry.name), checkouts, bare);
}

/** The commits in git folder `folder` that none of its remotes had when it last asked them. */
function ownCommits(folder: string): Promise<string> {
	// A removed submodule still names its checkout, which is gone: `--work-tree` replaces that.
	const at = [`--git-dir=${folder}`, `--work-tree=${folder}`];
	return git(folder, [...at, "log", "--format=%h %s", "--all", "--not", "--remotes", "--"]);
}

/**
 * Names what is staged in worktree `cwd` (empty: gone), the content of every file that differs from HEAD, and all of
 * `nested` and of the submodules' repositories in `own`.
 */
async function contentOf(cwd: string, own: string, nested: readonly Nested[]): Promise<string> {
	const hash = createHash("sha256");
	const paths = new Set(nested.map(({ path }) => path));
	if (cwd !== "") {
		hash.update(await git(cwd, ["ls-files", "--stage", "-z"]));
		const changed = await git(cwd, ["diff", "--name-only", "--no-renames", "-z", "HEAD"]);
		const others = await git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]);
		for (const path of [...changed.split("\0"), ...others.split("\0")]) if (path !== "") paths.add(join(cwd, path));
	}
	for (const path of [...paths].sort()) await addTo(hash, path);
	if (own !== "") await addTo(hash, join(own, "modules"));
	return hash.digest("hex");
}

/** Adds the file or folder at `path` to `hash`; nothing there is told apart too. */
async function addTo(hash: Hash, path: string): Promise<void> {
	// Read as another name than it has.
	if (path.includes("\ufffd")) throw new Error(`the name of ${path} is no UTF-8`);
	const stat = await lstat(path).catch(ignoring(isMissing));
	hash.update(JSON.stringify([path, stat?.mode ?? 0]));
	if (stat?.isSymbolicLink()) hash.update(await readlink(path));
	else if (stat?.isFile()) for await (const chunk of createReadStream(path)) hash.update(chunk);
	else if (stat?.isDirectory())
		// A repository's index changes when git only looks at it; what is staged is among its objects.
		for (const name of (await readdir(path)).sort())
			if (name !== "index" || !existsSync(join(path, "HEAD"))) await addTo(hash, join(path, name));
}

const asideOf = (path: string) => `${path}.removed`;

/** Whether `setAside` moved the worktree at `path`. */
export const isAside = (path: string) => existsSync(asideOf(path));

/** Moves the worktree at `path`, just looked at (`holdsOf`), out of its place in one step. */
export async function setAside(path: string): Promise<void> {
	if (existsSync(path)) await rename(path, asideOf(path));
}

/** Undoes `setAside` while branch `branch` is still there. */
export async function putBack(repository: string, { path, branch }: { path: string; branch: string }): Promise<void> {
	if (isAside(path) && !existsSync(path) && (await commitOf(repository, refOf(branch))) !== "")
		await rename(asideOf(path), path);
}

/**
 * Deletes branch `branch` at `tip` and the worktree set aside from `path`, its folder last: while that is there, a run
 * after a crash knows that all of it was looked at.
 */
export async function clearAside(
	repository: string,
	{ path, branch, tip }: { path: string; branch: string; tip: string },
): Promise<void> {
	if (existsSync(path)) throw new Error(`the folder ${path} is there again`);
	// First: refused when someone committed on it meanwhile, and then the worktree can still be put back.
	if (tip !== "") await dropBranch(repository, branch, tip);
	if ((await worktreesOf(repository)).some((tree) => tree.path === path))
		await git(repository, ["worktree", "remove", path]);
	await removeScratch(path);
	await rm(asideOf(path), { recursive: true, force: true });
}
