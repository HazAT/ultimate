// The folders the `claude` processes use, all in one of this user's own in the system's temp folder, 0700 like each in it:
// one that stays empty, and one per process with what it is started with (the system prompt, the list of tools). A process
// removes its own; one whose worker was killed is removed later by any other, once that worker is gone.
import { chmod, lstat, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

/** This user's folder; refuses one that another user put there first. */
async function ownFolder(): Promise<string> {
	const { uid } = userInfo();
	const folder = join(tmpdir(), `pi-roam-claude-code-${uid}`);
	await mkdir(folder, { recursive: true, mode: 0o700 });
	const found = await lstat(folder);
	if (!found.isDirectory() || (process.platform !== "win32" && found.uid !== uid))
		throw new Error(`Claude Code: ${folder} belongs to somebody else`);
	await chmod(folder, 0o700);
	return folder;
}

/**
 * Where the command runs: always the same folder, with nothing in it. The command tells the model its path and keeps logs
 * per path, and the folder the agent works in may be on another machine.
 */
export async function emptyFolder(): Promise<string> {
	const folder = join(await ownFolder(), "empty");
	await mkdir(folder, { recursive: true, mode: 0o700 });
	return folder;
}

/** A new folder for one process of this worker. Its name says whose it is. */
export async function runFolder(): Promise<string> {
	return mkdtemp(join(await ownFolder(), `run-${process.pid}-`));
}

/** Removes the folders of workers that are gone. */
export async function sweepRunFolders(): Promise<void> {
	const folder = await ownFolder();
	for (const name of await readdir(folder)) {
		const owner = /^run-(\d+)-/.exec(name)?.[1];
		if (owner !== undefined && !lives(Number(owner))) await rm(join(folder, name), { recursive: true, force: true });
	}
}

/** Whether process `pid` runs. One that took over a dead worker's id only delays the removal. */
function lives(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}
