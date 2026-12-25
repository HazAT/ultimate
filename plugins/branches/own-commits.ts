// Commits an agent makes of its own files, on the target branch in the folder people have open: only files named one by one,
// under the lock the landers share while one moves the target. No check runs here; the next landing's run over them.
import { lstat, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Ctx, FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { git, refOf, run } from "../shared/git.ts";
import { OwnCommits } from "./contract.server.ts";
import { whileMoving } from "./landing-lock.ts";
import { refused, repositoryOf } from "./own.ts";
import { BranchesStore } from "./stored.ts";

/** How long git may take, in ms. */
const TIME = 60_000;
/** GitHub takes no file of 100 MB, and one in the target's history would stop every push for good. */
const LARGEST = 50_000_000;
/** How often git is tried while another one holds the checkout. */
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
			open: async ({ folders, since }, ctx) => {
				const settings = await repository(ctx);
				if (settings === null || folders.length === 0) return [];
				const paths = await changedIn(settings.folder, folders);
				return Promise.all(
					paths.map(async (path) => ({ path, before: (await changedAt(settings.folder, path)) < since })),
				);
			},
			commit: async ({ folders, files, since, message }, ctx) => {
				const settings = await repository(ctx);
				if (settings === null) throw refused("this project has no repository to commit to");
				const { folder, common, target } = settings;
				const paths = [...new Set(await Promise.all(files.map((file) => pathIn(folder, folders, file))))];
				const signal = ctx.abortSignal ?? new AbortController().signal;
				return whileMoving(common, signal, async () => {
					const { out: on } = await run(folder, ["symbolic-ref", "--quiet", "HEAD"]);
					if (on !== refOf(target))
						throw refused(`${target}, where this is committed, is not checked out in the project's folder now`);
					const changed = new Set(await changedIn(folder, paths));
					for (const path of paths) {
						if (!changed.has(path))
							throw refused(`${path} has nothing to commit: it is as committed, ignored or not there`);
						if ((await changedAt(folder, path)) < since)
							throw refused(
								`${path} was changed before this chat began, so it is somebody else's work: leave it to them`,
							);
					}
					await commitOnly(folder, paths, message);
					return { commit: await git(folder, ["rev-parse", "HEAD"]), files: paths };
				});
			},
		};
	});
}

/** `file` from the repository's top; refused unless it is, or was, a plain file in one of `folders`, by no link. */
async function pathIn(folder: string, folders: readonly string[], file: string): Promise<string> {
	const full = resolve(folder, file);
	const path = relative(folder, full);
	const isIn = (parent: string) => path.startsWith(`${parent}/`);
	if (isAbsolute(path) || path.split(sep).includes(".git") || !folders.some(isIn))
		throw refused(`${file} is not in ${folders.join(" or ")}, the only place whose files are committed this way`);
	const found = await lstat(full).catch(() => undefined);
	if (found !== undefined && !found.isFile())
		throw refused(`${file} is ${found.isDirectory() ? "a folder" : "no plain file"}: name single files`);
	if ((found?.size ?? 0) > LARGEST)
		throw refused(`${file} is larger than ${LARGEST / 1_000_000} MB: it doesn't belong into the repository`);
	const parent = dirname(full);
	if (found !== undefined && (await realpath(parent)) !== join(await realpath(folder), dirname(path)))
		throw refused(`${file} is reached through a link`);
	return path;
}

/** The files in `paths` that differ from the last commit, ignored ones aside, from the repository's top. */
async function changedIn(folder: string, paths: readonly string[]): Promise<string[]> {
	const args = ["--literal-pathspecs", "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all", "--"];
	const listed = await git(folder, [...args, ...paths], AbortSignal.timeout(TIME));
	return listed.split("\0").flatMap((line) => (line === "" ? [] : [line.slice(3)]));
}

/** When `path` was changed last, in ms, by the clock no program sets; of one that is gone, its folder. */
async function changedAt(folder: string, path: string): Promise<number> {
	for (let at = join(folder, path); ; at = dirname(at)) {
		const found = await stat(at).catch(() => undefined);
		if (found !== undefined) return found.ctimeMs;
	}
}

/** Commits `paths` alone. No signal ends it: cut off, it could leave them staged. */
async function commitOnly(folder: string, paths: readonly string[], message: string): Promise<void> {
	const literal = (...args: string[]) => run(folder, ["--literal-pathspecs", ...args, "--", ...paths]);
	for (let tries = 1; ; tries++) {
		const added = await literal("add");
		// `--only`: what somebody staged of other files stays staged, and out of it.
		const done =
			added.code === 0 ? await literal("commit", "--quiet", "--only", "--cleanup=whitespace", "-m", message) : added;
		if (done.code === 0) return;
		if (added.code === 0) await literal("reset", "--quiet");
		const said = done.err || done.out;
		if (!/\.lock'?: File exists/.test(said) || tries >= TRIES)
			throw refused(`nothing was committed: ${said.replaceAll(folder, "<folder>")}`);
		await sleep(500);
	}
}
