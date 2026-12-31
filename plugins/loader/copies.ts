// Copies of the Pi's stored data. A plugin's new version may move its tables to a version the old code refuses, and Pi
// Roam has no way back (its docs/data.md), so a load that may do that is preceded by one. They hold the Pi's sign-ins: 0700.
import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

/** How many copies stay. */
export const KEPT = 3;

/** The names of our copies: when, then the commit. A folder of any other name there is somebody's own. */
const OURS = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[0-9a-f]{7}(\.partial)?$/;

/**
 * Copies every store in data folder `data` (the server's and each session's) into a new folder of `into`, each as it is at
 * one moment; the new one's path. A folder there without `.partial` is always a whole copy. The older ones stay until
 * `dropOldCopies`: a load that is called off after its copy takes only that one back. `copied` hears how much of it is
 * done, from 0 to 1, by the stores' sizes.
 */
export async function copyStores(
	data: string,
	into: string,
	commit: string,
	copied: (done: number) => void,
): Promise<string> {
	const made = join(into, `${new Date().toISOString().replace(/[:.]/g, "-")}-${commit.slice(0, 7)}`);
	const partial = `${made}.partial`;
	await mkdir(into, { recursive: true, mode: 0o700 });
	for (const left of await readdir(into))
		if (OURS.test(left) && left.endsWith(".partial")) await rm(join(into, left), { recursive: true, force: true });
	// Whole ones of loads that were cut off don't pile up.
	await dropOldCopies(into);
	const sessions = existsSync(join(data, "workers")) ? await readdir(join(data, "workers")) : [];
	const stores = ["server", ...sessions.map((session) => join("workers", session))]
		.map((store) => ({ store, from: join(data, store, "store.sqlite") }))
		.filter(({ from }) => existsSync(from));
	const sizes = await Promise.all(stores.map(async ({ from }) => (await stat(from)).size));
	const all = sizes.reduce((sum, size) => sum + size, 0) || 1;
	let before = 0;
	for (const [at, { store, from }] of stores.entries()) {
		const size = sizes[at]!;
		const to = join(partial, store, "store.sqlite");
		await mkdir(dirname(to), { recursive: true, mode: 0o700 });
		const database = new DatabaseSync(from, { readOnly: true });
		try {
			// One moment held for the whole copy: without it, it begins again at each write of a busy session.
			database.exec("BEGIN");
			database.prepare("SELECT count(*) FROM sqlite_master").get();
			await backup(database, to, {
				progress: ({ totalPages, remainingPages }) =>
					copied((before + (size * (totalPages - remainingPages)) / totalPages) / all),
			});
			await chmod(to, 0o600);
			before += size;
		} finally {
			database.close();
		}
	}
	await rename(partial, made);
	return made;
}

/** Drops all of our copies in `into` but the last `KEPT`. */
export async function dropOldCopies(into: string): Promise<void> {
	// Their names begin with the time.
	const all = (await readdir(into)).filter((each) => OURS.test(each)).sort();
	for (const old of all.slice(0, -KEPT)) await rm(join(into, old), { recursive: true, force: true });
}
