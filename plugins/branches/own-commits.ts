// Commits an agent makes of its own files, on the target branch in the folder people have open: only files named one by one, as
// its caller knows them, under the lock the landers share while one moves the target. No check runs here; the next landing's run
// over them.
import { lstat, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Ctx, FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { codeOf, ignoring, isMissing } from "../shared/errors.ts";
import { commitOf, git, refOf, run } from "../shared/git.ts";
import { type OpenFile, OwnCommits } from "./contract.server.ts";
import { whileMoving } from "./landing-lock.ts";
import { refused, repositoryOf } from "./own.ts";
import { BranchesStore } from "./stored.ts";

/** How long git may take, in ms. */
const TIME = 60_000;
/** GitHub takes no file of 100 MB, and one in the target's history would stop every push for good. */
const LARGEST = 50_000_000;
/** How often git is tried while another one has the folder's index. */
const TRIES = 10;

export function serveOwnCommits(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(OwnCommits, ({ workspace }, self) => {
		const store = self.get(BranchesStore, {});
		const runtime = self.registry(ServerRuntime);
		const repository = async (ctx: Ctx<PiRoamPrincipal>) => {
			const found = await runtime.value.host.root((root) => repositoryOf(workspace, root), ctx);
			return found === undefined ? null : store.repository({ repository: found.repository }, ctx);
		};
		return {
			folder: async (_args, ctx) => (await repository(ctx))?.folder ?? null,
			open: async ({ folders }, ctx) => {
				const settings = await repository(ctx);
				return settings === null || folders.length === 0 ? [] : openIn(settings.folder, folders);
			},
			commit: async ({ folders, files, message }, ctx) => {
				const settings = await repository(ctx);
				if (settings === null) throw refused("this project has no repository to commit to");
				const { folder, common, target } = settings;
				const signal = ctx.abortSignal ?? new AbortController().signal;
				return whileMoving(common, signal, async () => {
					const { out: on } = await run(folder, ["symbolic-ref", "--quiet", "HEAD"]);
					if (on !== refOf(target))
						throw refused(`${target}, where this is committed, is not checked out in the project's folder now`);
					for (const under of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"])
						if ((await commitOf(folder, under)) !== "")
							throw refused("somebody merges in the project's folder now: try again once that is done");
					for (const { path } of files) await checkPlace(folder, folders, path);
					const paths = [...new Set(files.map(({ path }) => path))];
					const now = new Map((await openIn(folder, paths)).map((each) => [each.path, each]));
					for (const { path, changed } of files) {
						const found = now.get(path);
						if (found === undefined)
							throw refused(`${path} has nothing to commit: it is as committed, ignored or not there`);
						if (found.staged)
							throw refused(
								`${path} is staged in git, which is somebody's work under way. If you staged it yourself, take that back (\`git restore --staged\`) and try again`,
							);
						if (found.changed !== changed) throw refused(changedMeanwhile(path));
					}
					return { commit: await commitOnly(folder, target, files, message) };
				});
			},
		};
	});
}

/** Refuses `path` unless it is, or was, a plain file in one of `folders`, by no link. */
async function checkPlace(folder: string, folders: readonly string[], path: string): Promise<void> {
	const isIn = (parent: string) => path.startsWith(`${parent}/`);
	if (
		isAbsolute(path) ||
		path !== relative(folder, resolve(folder, path)) ||
		path.split(sep).includes(".git") ||
		!folders.some(isIn)
	)
		throw refused(`${path} is not in ${folders.join(" or ")}, the only place whose files are committed this way`);
	const full = join(folder, path);
	const found = await lstat(full).catch(ignoring(isMissing));
	if (found === undefined) return;
	if (!found.isFile())
		throw refused(`${path} is ${found.isDirectory() ? "a folder" : "no plain file"}: name single files`);
	if (found.size > LARGEST) throw refused(`${path} is ${TOO_LARGE}`);
	if ((await realpath(dirname(full))) !== join(await realpath(folder), dirname(path)))
		throw refused(`${path} is reached through a link`);
}
const TOO_LARGE = `larger than ${LARGEST / 1_000_000} MB: it doesn't belong into the repository`;

/** The files in `paths` that differ from the last commit, ignored ones aside. */
async function openIn(folder: string, paths: readonly string[]): Promise<OpenFile[]> {
	const args = ["--literal-pathspecs", "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all", "--"];
	const listed = await git(folder, [...args, ...paths], AbortSignal.timeout(TIME));
	/** Whether each is staged. One taken out of the index that is still there stands on two lines. */
	const found = new Map<string, boolean>();
	for (const line of listed.split("\0")) {
		if (line === "") continue;
		const path = line.slice(3);
		// ` A`: only announced to git, which is somebody's doing too.
		const staged = !" ?".includes(line[0]!) || line[1] === "A";
		found.set(path, staged || found.get(path) === true);
	}
	return Promise.all([...found].map(async ([path, staged]) => ({ path, staged, ...(await stateOf(folder, path)) })));
}

/** A file stands where a folder of the path would. */
const isNoFolder = (error: unknown) => codeOf(error) === "ENOTDIR";

/** How `path` is on the disk now. */
async function stateOf(folder: string, path: string): Promise<Pick<OpenFile, "changed" | "gone">> {
	const full = join(folder, path);
	for (let at = full; ; at = dirname(at)) {
		const found = await lstat(at).catch(ignoring(isMissing, isNoFolder));
		if (found !== undefined) return { changed: Math.trunc(found.ctimeMs * 1000), gone: at !== full };
	}
}

type File = { readonly path: string; readonly changed: number };

/**
 * Commits `files` alone on branch `target`, which is checked out in `folder`, and answers the commit. What goes in is taken into an
 * index of its own and looked at there, so that nothing in between changes it and nobody's staged work is touched.
 */
async function commitOnly(folder: string, target: string, files: readonly File[], message: string): Promise<string> {
	const paths = files.map(({ path }) => path);
	const before = await git(folder, ["rev-parse", "HEAD"]);
	const own = await mkdtemp(join(tmpdir(), "ultimate-commit-"));
	try {
		const inOwn = async (...args: string[]) => {
			const env = { GIT_INDEX_FILE: join(own, "index") };
			const { code, out, err } = await run(folder, ["--literal-pathspecs", ...args], undefined, env);
			if (code !== 0) throw refused(`nothing was committed: ${(err || out).replaceAll(folder, "<folder>")}`);
			return out;
		};
		await inOwn("read-tree", before);
		await inOwn("add", "--", ...paths);
		await checkTaken(folder, await inOwn("ls-files", "--stage", "-z", "--", ...paths));
		for (const { path, changed } of files)
			if ((await stateOf(folder, path)).changed !== changed) throw refused(changedMeanwhile(path));
		const tree = await inOwn("write-tree");
		const commit = await git(folder, ["commit-tree", tree, "-p", before, "-m", message]);
		// Only if nothing else moved it.
		await git(folder, ["update-ref", "-m", "commit: a specialist's files", refOf(target), commit, before]);
		await follow(folder, before, paths);
		return commit;
	} finally {
		await rm(own, { recursive: true, force: true });
	}
}

/** Has the folder's own index say of `paths` what the new commit does, but for one somebody staged since `before`. */
async function follow(folder: string, before: string, paths: readonly string[]): Promise<void> {
	const literal = (...args: string[]) => run(folder, ["--literal-pathspecs", ...args, "--", ...paths]);
	const { out } = await literal("diff-index", "--cached", "--name-only", "-z", before);
	const staged = new Set(out.split("\0"));
	const free = paths.filter((path) => !staged.has(path));
	for (let tries = 1; free.length > 0; tries++) {
		const { code, out, err } = await run(folder, ["--literal-pathspecs", "reset", "--quiet", "--", ...free]);
		if (code === 0) return;
		// The commit stands: a git of somebody's has the index for a moment.
		if (tries >= TRIES)
			throw new Error(`branches: committed, but git's index in the folder still has the old files: ${err || out}`);
		await sleep(500);
	}
}

/** Refuses what git took unless all of it are plain files of a size that can be pushed. */
async function checkTaken(folder: string, listed: string): Promise<void> {
	for (const line of listed.split("\0")) {
		const [, mode = "", object = "", path = ""] = /^(\d+) (\w+) \d\t(.*)$/s.exec(line) ?? [];
		if (path === "") continue;
		if (!mode.startsWith("100")) throw refused(`${path} is no plain file: name single files`);
		if (Number(await git(folder, ["cat-file", "-s", object])) > LARGEST) throw refused(`${path} is ${TOO_LARGE}`);
	}
}

const changedMeanwhile = (path: string) => `${path} was changed by somebody else meanwhile: look at it first`;
