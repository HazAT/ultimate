// The lock the landers of one repository share while one of them moves its target, whichever program they belong to: so
// its file's name and kind stay as they are. Git writes a fast-forward's files before it moves the branch, so of two at
// once the loser's files would stay staged in the checkout.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

/** How long a landing waits for the lock, in ms. */
const WAIT = 2 * 60_000;

/** SQLite's code for a lock somebody else has. */
const BUSY = 5;

/**
 * Runs `move` holding the lock of the repository whose shared git folder is `common`; throws, `move` not run, once it stayed
 * busy for `wait` ms. The kernel frees it when its holder ends, however that ends. The file is never deleted: a waiting
 * lander would lock one that another no longer sees.
 */
export async function whileMoving<T>(
	common: string,
	signal: AbortSignal,
	move: () => Promise<T>,
	wait = WAIT,
): Promise<T> {
	const path = join(common, "ultimate-landing.lock.db");
	const database = new DatabaseSync(path, { timeout: 0 });
	try {
		const end = performance.now() + wait;
		while (!taken(database)) {
			if (performance.now() >= end)
				throw new Error(
					`another lander held the landing lock for ${wait / 1000} seconds, so nothing was moved. Find out what holds ${path} (\`fuser\` lists who has it open; never delete it), then submit again`,
				);
			await sleep(50);
			signal.throwIfAborted();
		}
		try {
			return await move();
		} finally {
			database.exec("ROLLBACK");
		}
	} finally {
		database.close();
	}
}

function taken(database: DatabaseSync): boolean {
	try {
		database.exec("BEGIN EXCLUSIVE");
		return true;
	} catch (error) {
		if ((error as { errcode?: number }).errcode !== BUSY) throw error;
		return false;
	}
}
