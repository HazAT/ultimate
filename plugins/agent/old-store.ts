// The stores of old Ultimate projects, of the app before Pi Roam, read without changing anything. The app may run and write
// meanwhile. SQLite writes beside a store even on a read-only connection, so it never sees this one: its files are copied
// with plain reads into a private folder, only the copy is opened, and it is removed before the first answer.
import {
	closeSync,
	constants,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readdirSync,
	readFileSync,
	readSync,
	realpathSync,
	rmSync,
	statSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type OldProject = {
	readonly name: string;
	/** Its repository; unknown where the app never wrote it down. */
	readonly root?: string;
	/** Where the app keeps its store. */
	readonly home: string;
	readonly openedAt?: number;
	readonly hasStore: boolean;
};

const STORE = "state.sqlite";

function projectAt(home: string): OldProject {
	const about = join(home, "project.json");
	const { name, root, openedAt } = existsSync(about) ? JSON.parse(readFileSync(about, "utf8")) : ({} as never);
	return { name: name ?? basename(home), root, home, openedAt, hasStore: existsSync(join(home, STORE)) };
}

export function oldProjects(): OldProject[] {
	const folder = join(homedir(), ".ultimate/projects");
	if (!existsSync(folder)) return [];
	return readdirSync(folder, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map(({ name }) => projectAt(join(folder, name)))
		.sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0));
}

/** The project `asked` names: by its name, its repository, or the folder of its store wherever that is. */
export function oldProject(asked: string): OldProject {
	const path = resolve(asked);
	if (existsSync(join(path, STORE))) return projectAt(path);
	const word = asked.toLowerCase();
	const found = oldProjects().filter(
		({ name, root, home }) =>
			[name, basename(root ?? home), basename(home)].some((each) => each.toLowerCase() === word) || root === path,
	);
	if (found.length === 1) return found[0]!;
	if (found.length === 0) throw new Error(`There is no old project "${asked}" here. \`projects\` lists them.`);
	throw new Error(
		`Several old projects fit "${asked}". Name one by its folder: ${found.map(({ home }) => home).join(", ")}`,
	);
}

/** The first bytes of the log: they change whenever SQLite starts the log anew. */
function logHead(log: string): string {
	if (!existsSync(log)) return "";
	const file = openSync(log, "r");
	try {
		const head = Buffer.alloc(32);
		return head.toString("hex", 0, readSync(file, head));
	} finally {
		closeSync(file);
	}
}

/**
 * Copies the store and its log into `folder`. The app writes to the store only what its log holds, and the log is copied
 * second: whatever changed in the store meanwhile is in the copied log too, which counts. That holds until SQLite starts the
 * log anew, and without a log while the store stays as it is. Else it is copied again.
 */
function copied(store: string, folder: string): string {
	const log = `${store}-wal`;
	const journal = statSync(`${store}-journal`, { throwIfNoEntry: false });
	if (journal?.size) throw new Error(`${store} has a journal the app never writes. Nothing was read.`);
	const state = () => {
		const { ino, size, mtimeNs } = statSync(store, { bigint: true });
		return logHead(log) || [ino, size, mtimeNs].join(" ");
	};
	const to = join(folder, STORE);
	for (let tries = 0; tries < 10; tries++) {
		const before = state();
		rmSync(`${to}-wal`, { force: true });
		copyFileSync(store, to, constants.COPYFILE_FICLONE);
		try {
			copyFileSync(log, `${to}-wal`, constants.COPYFILE_FICLONE);
		} catch (error) {
			// Without the app there is none. One that went away just now shows in the state.
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
		if (state() === before) return to;
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
	}
	throw new Error(
		"The old app wrote all the time while its store was copied. Nothing was read. Try again, or stop the app first.",
	);
}

/** A copy that shares its blocks with the store is in no cache: read in one go, SQLite finds it there, seven times as fast. */
function warmed(file: string): void {
	const copy = openSync(file, "r");
	const buffer = Buffer.alloc(4 << 20);
	while (readSync(copy, buffer) > 0);
	closeSync(copy);
}

const alive = (pid: number) => {
	try {
		return process.kill(pid, 0);
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
};

/** The versions of the store's tables this code was written for. */
const TABLES = [1, 2, 3];

/** `whole`: more of it than its documents will be read. */
export function openStore({ name, home, hasStore }: OldProject, whole = false): DatabaseSync {
	if (!hasStore)
		throw new Error(
			`"${name}" has no ${STORE} in ${home}: an Ultimate before 2026.12 kept it another way. Open it once in the newest Ultimate app, then try again.`,
		);
	const own = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "ultimate-adopt");
	mkdirSync(own, { recursive: true, mode: 0o700 });
	// What a run that was killed left behind.
	for (const left of readdirSync(own))
		if (!alive(Number.parseInt(left, 10))) rmSync(join(own, left), { recursive: true, force: true });
	const folder = mkdtempSync(join(own, `${process.pid}-`));
	try {
		// SQLite keeps the log beside the file itself, not beside a link to it.
		const copy = copied(realpathSync(join(home, STORE)), folder);
		if (whole) warmed(copy);
		const database = new DatabaseSync(copy);
		database.exec("PRAGMA temp_store = MEMORY");
		const known = database.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'durable_schema'").get();
		const { version } = (known && database.prepare("SELECT max(version) AS version FROM durable_schema").get()) ?? {};
		if (!TABLES.includes(version as number))
			throw new Error(
				`The store of "${name}" has version ${version ?? "unknown"}, and this command knows ${TABLES.join(", ")}. Nothing was read from it.`,
			);
		return database;
	} finally {
		// The open connection keeps reading it; nobody else can any more.
		rmSync(folder, { recursive: true, force: true });
	}
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Path = readonly (string | number)[];
/** A change as the app stores it: replace, set, delete, append to a text, cut its start, splice and reorder a list. */
type Change =
	| readonly ["r", Json]
	| readonly ["s", Path, Json]
	| readonly ["d", Path]
	| readonly ["a", Path, string]
	| readonly ["t", Path, number]
	| readonly ["p", Path, number, number, Json[]]
	| readonly ["m", Path, number[]];

const at = (value: Json, path: Path) => path.reduce<Json>((inner, key) => (inner as Json[])[key as number]!, value);

function changed(value: Json, change: Change): Json {
	if (change[0] === "r") return change[1];
	const path = change[1];
	if (change[0] === "p") (at(value, path) as Json[]).splice(change[2], change[3], ...change[4]);
	else if (change[0] === "m") {
		const list = at(value, path) as Json[];
		list.splice(0, list.length, ...change[2].map((from) => list[from]!));
	} else {
		const inner = at(value, path.slice(0, -1)) as Record<string, Json>;
		const key = path.at(-1)!;
		if (change[0] === "s") inner[key] = change[2];
		else if (change[0] === "a") inner[key] = `${inner[key]}${change[2]}`;
		else if (change[0] === "t") inner[key] = (inner[key] as string).slice(change[2]);
		else if (change[0] === "d" && Array.isArray(inner)) inner.splice(key as number, 1);
		else if (change[0] === "d") delete inner[key];
		else throw new Error(`The old store has a change of a kind this command doesn't know: ${change[0]}`);
	}
	return value;
}

/** The app's documents this command reads, each with the version it was written for. */
const DOCUMENTS = { "lineage.memory": 1, todos: 2, goal: 1, "ultimate.automations": 3, "ultimate.metadata": 1 };

/** Every document of `kind` as it is now, by the conversation it belongs to. */
export function documents<T>(database: DatabaseSync, kind: keyof typeof DOCUMENTS): Map<number, T> {
	const rows = database
		.prepare(
			`SELECT d.owner_id AS owner, r.kind, r.version, r.content FROM documents d JOIN document_revisions r ON r.document_id = d.id
			WHERE d.kind IN (?, json_quote(?)) AND d.retired_at IS NULL
			AND r.seq >= (SELECT max(seq) FROM document_revisions WHERE document_id = d.id AND kind = 'base') ORDER BY d.id, r.seq`,
		)
		.all(kind, kind) as { owner: number; kind: string; version: number; content: string }[];
	const found = new Map<number, Json>();
	for (const { owner, kind: is, version, content } of rows) {
		if (version > DOCUMENTS[kind])
			throw new Error(
				`The old store keeps "${kind}" in version ${version}, and this command knows ${DOCUMENTS[kind]}. Nothing was read from it.`,
			);
		const value = JSON.parse(content);
		found.set(owner, is === "base" ? value : (value as Change[]).reduce(changed, found.get(owner)!));
	}
	return found as Map<number, unknown> as Map<number, T>;
}
