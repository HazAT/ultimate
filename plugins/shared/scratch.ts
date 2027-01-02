// A worktree's scratch folder: its commands' `TMPDIR`, so that what they put there goes with the worktree instead of
// filling the machine's /tmp, often a small tmpfs shared by every session. It lies under the user's cache, not beside the
// worktree: a Unix socket's path may be at most 107 characters, and Chromium puts one in `TMPDIR`. Its name comes from
// the worktree's path, so nothing is stored and every plugin finds it; a file in it names the worktree, for `sweepScratch`.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** The file in a scratch folder that names its worktree. */
const OWNER = ".worktree";

/** Where every scratch folder lies. */
const scratchRoot = () => join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "ultimate", "tmp");

/** The scratch folder of the worktree at `worktree`, whether or not it is there. */
export const scratchOf = (worktree: string): string =>
	join(scratchRoot(), createHash("sha256").update(resolve(worktree)).digest("hex").slice(0, 12));

/** Makes the scratch folder of `worktree` where it is missing, and answers it. */
export function makeScratch(worktree: string): string {
	const folder = scratchOf(worktree);
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	const owner = join(folder, OWNER);
	if (!existsSync(owner)) writeFileSync(owner, resolve(worktree));
	return folder;
}

/** The scratch folder of `folder` where one was made for it (a branch's worktree), else `undefined`. */
export function scratchIfAny(folder: string): string | undefined {
	const scratch = scratchOf(folder);
	try {
		return readFileSync(join(scratch, OWNER), "utf8") === resolve(folder) ? scratch : undefined;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

/** Removes the scratch folder of `worktree` with all it holds. */
export async function removeScratch(worktree: string): Promise<void> {
	await rm(scratchOf(worktree), { recursive: true, force: true });
}

/** Empties the scratch folder of `worktree`, and answers it. */
export async function freshScratch(worktree: string): Promise<string> {
	await removeScratch(worktree);
	return makeScratch(worktree);
}

/**
 * Removes the scratch folders whose worktree is gone, as after a crash or a worktree removed by hand. One whose worktree
 * is set aside for removal (`<path>.removed`) stays until that is done, as it may be put back; one that names no
 * worktree (yet) stays too.
 */
export async function sweepScratch(): Promise<number> {
	const root = scratchRoot();
	if (!existsSync(root)) return 0;
	let swept = 0;
	for (const name of await readdir(root)) {
		const folder = join(root, name);
		const worktree = await readFile(join(folder, OWNER), "utf8").catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT" || error.code === "ENOTDIR") return "";
			throw error;
		});
		// Looked at again after its place aside: a worktree put back meanwhile is seen then (a rename is one step).
		if (worktree === "" || existsSync(worktree) || existsSync(`${worktree}.removed`) || existsSync(worktree))
			continue;
		await rm(folder, { recursive: true, force: true });
		swept++;
	}
	return swept;
}
