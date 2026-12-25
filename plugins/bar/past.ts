// What sessions used and didn't say themselves: before this plugin came, or right before their process ended. Read from
// their files, each again only once it changed. A file is only ever read, and no lock is taken that its session's process
// could notice.
import { copyFile, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import {
	ArchivedPlace,
	type Context,
	isChordError,
	Locate,
	NOT_ASKED,
	type PersonId,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { type Ledger, sum, usedOf } from "./ledger.ts";
import { projectOn } from "./live.ts";
import type { ByProvider } from "./own.ts";

/** The sessions that have a folder. */
export async function sessionsWithFiles(dataDir: string): Promise<SessionId[]> {
	const found = await readdir(join(dataDir, "workers"), { withFileTypes: true }).catch(ifThere);
	return (found ?? []).filter((each) => each.isDirectory()).map(({ name }) => name as SessionId);
}

const fileOf = (session: SessionId, dataDir: string) => join(dataDir, "workers", session, "store.sqlite");

function ifThere(error: NodeJS.ErrnoException): undefined {
	if (error.code !== "ENOENT") throw error;
}

/** When `session`'s file changed last; 0: it has none. */
export async function changedAt(session: SessionId, dataDir: string): Promise<number> {
	const file = fileOf(session, dataDir);
	const found = await Promise.all([file, `${file}-wal`].map((each) => stat(each).catch(ifThere)));
	return Math.max(0, ...found.map((each) => each?.mtimeMs ?? 0));
}

/** What `session` used by its file; `null`: it can't be read, which costs only that session. */
export async function readPast(
	session: SessionId,
	{ dataDir, cacheDir }: ServerRuntime,
	ctx: Context,
): Promise<ByProvider | null> {
	try {
		return await usedIn(fileOf(session, dataDir), cacheDir);
	} catch (error) {
		reportError(`bar: what session ${session} used before`, error, ctx);
		return null;
	}
}

async function usedIn(file: string, cacheDir: string): Promise<ByProvider> {
	if (!(await stat(`${file}-wal`).catch(ifThere))?.size) {
		const url = pathToFileURL(file);
		// SQLite then takes no lock and leaves no files of its own beside it.
		url.searchParams.set("immutable", "1");
		return ledgersIn(url);
	}
	// A process that was killed left a log to merge, which only a copy may.
	const copy = await mkdtemp(join(cacheDir, "ultimate-bar-"));
	try {
		await copyFile(file, join(copy, "store.sqlite"));
		await copyFile(`${file}-wal`, join(copy, "store.sqlite-wal"));
		return ledgersIn(pathToFileURL(join(copy, "store.sqlite")));
	} finally {
		await rm(copy, { recursive: true, force: true });
	}
}

/** Pi Roam's own tables, which a release may change: each ledger whole, its newest revision last. */
const LEDGERS = `SELECT d.version, (
		SELECT content FROM chord_revisions r WHERE r.document_id = d.id AND r.kind = 'base' ORDER BY seq DESC LIMIT 1
	) AS content FROM chord_documents d WHERE d.kind = 'pi.usage' AND d.retired_at IS NULL`;

function ledgersIn(url: URL): ByProvider {
	const store = new DatabaseSync(url);
	try {
		const rows = store.prepare(LEDGERS).all() as { version: number; content: string }[];
		if (rows.some(({ version }) => version !== 1)) throw new Error("bar: a ledger of a version this doesn't know");
		return sum(
			rows.flatMap(({ content }) => usedOf(JSON.parse(content) as Ledger, (provider) => ({ provider, plan: "" }))),
		);
	} finally {
		store.close();
	}
}

/** The project an archived session is in, as an owner's list of the archive shows it; `""`: none, or not known. */
export async function archivedIn(
	session: SessionId,
	owner: PersonId,
	host: ServerRuntime["host"],
	ctx: Context,
): Promise<string> {
	const principal: PiRoamPrincipal = { kind: "person", person: owner, name: "" };
	try {
		const parent = await host.root(
			async (root) => (await root.get(ArchivedPlace, { workspace: session })).parent.value,
			ctx,
			{ principal },
		);
		return await projectOf(parent, host, ctx);
	} catch (error) {
		if (!isChordError(error, "forbidden")) reportError(`bar: where session ${session} is`, error, ctx);
		return "";
	}
}

const projectOf = (workspace: WorkspaceId, host: ServerRuntime["host"], ctx: Context) =>
	host.root(async (root) => projectOn((await root.get(Locate, { ...NOT_ASKED, workspace })).located.value), ctx);
