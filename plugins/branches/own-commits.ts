// Commits an agent makes of its own files, on the target branch in the folder people have open: only files named one by one, as
// its caller knows them, under the lock the landers share while one moves the target. No check runs here; the next landing's run
// over them.
import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Ctx, FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { git, refOf, run } from "../shared/git.ts";
import { type OpenFile, OwnCommits } from "./contract.server.ts";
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
						if (found.changed !== changed)
							throw refused(`${path} was changed by somebody else meanwhile: look at it first`);
					}
					await commitOnly(folder, paths, message);
					return { commit: await git(folder, ["rev-parse", "HEAD"]) };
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
	const found = await lstat(full).catch(() => undefined);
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
	return Promise.all(
		listed
			.split("\0")
			.filter((line) => line !== "")
			.map(async (line) => {
				const path = line.slice(3);
				const found = await lstat(join(folder, path)).catch(() => undefined);
				// By the clock that no program sets, in microseconds.
				return { path, staged: !" ?".includes(line[0]!), changed: found ? Math.trunc(found.ctimeMs * 1000) : 0 };
			}),
	);
}

/** Commits `paths` alone, none of them staged before. No signal ends it: cut off, it could leave them staged. */
async function commitOnly(folder: string, paths: readonly string[], message: string): Promise<void> {
	const literal = (...args: string[]) => run(folder, ["--literal-pathspecs", ...args, "--", ...paths]);
	for (let tries = 1; ; tries++) {
		let done = await literal("add");
		if (done.code === 0) {
			// What git took: a file can have become something else since it was looked at.
			const why = await wrongIn(folder, paths);
			if (why === "") {
				// `--only`: what somebody staged of other files stays staged, and out of it.
				done = await literal("commit", "--quiet", "--only", "--cleanup=whitespace", "-m", message);
				if (done.code === 0) return;
			}
			await literal("reset", "--quiet");
			if (why !== "") throw refused(why);
		}
		const said = done.err || done.out;
		if (!/\.lock'?: File exists/.test(said) || tries >= TRIES)
			throw refused(`nothing was committed: ${said.replaceAll(folder, "<folder>")}`);
		await sleep(500);
	}
}

/** Why what is staged of `paths` may not be committed; empty when it may. */
async function wrongIn(folder: string, paths: readonly string[]): Promise<string> {
	const listed = await git(folder, ["--literal-pathspecs", "ls-files", "--stage", "-z", "--", ...paths]);
	for (const line of listed.split("\0")) {
		const [, mode = "", object = "", path = ""] = /^(\d+) (\w+) \d\t(.*)$/s.exec(line) ?? [];
		if (path === "") continue;
		if (!mode.startsWith("100")) return `${path} is no plain file: name single files`;
		if (Number(await git(folder, ["cat-file", "-s", object])) > LARGEST) return `${path} is ${TOO_LARGE}`;
	}
	return "";
}
