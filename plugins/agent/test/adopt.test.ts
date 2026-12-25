// The store of an old project is the only one there is, and its app may be running: looking into it changes nothing, neither
// in it nor beside it. Watched from outside, and its files refuse to be written.
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { SQLITE_MIGRATIONS } from "@earendil-works/pi-durable/storage/sqlite";

let folder: string;
let home: string;
let app: ChildProcess | undefined;
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), "ultimate-adopt-"));
	home = join(folder, ".ultimate/projects/shop-1");
	mkdirSync(home, { recursive: true });
	writeFileSync(join(home, "project.json"), JSON.stringify({ name: "shop", root: join(folder, "shop"), openedAt: 1 }));
});
afterEach(() => {
	app?.kill("SIGKILL");
	app = undefined;
	chmodSync(home, 0o700);
	rmSync(folder, { recursive: true });
});

/** The app: writes a memory, then its change, which stands in the log alone while it runs. Ends well when told so. */
async function appRuns(version = 3): Promise<ChildProcess> {
	const tables = SQLITE_MIGRATIONS.flatMap(({ statements }) => statements);
	const memory = { memories: { tabs: { kind: "decision", line: "Tabs", body: "The owner said so.", updated: 1 } } };
	const code = `
		const { DatabaseSync } = require("node:sqlite");
		const store = new DatabaseSync(${JSON.stringify(join(home, "state.sqlite"))});
		store.exec("PRAGMA journal_mode = WAL; CREATE TABLE durable_schema (singleton INTEGER PRIMARY KEY, version INTEGER)");
		store.exec("INSERT INTO durable_schema VALUES (1, ${version})");
		for (const statement of ${JSON.stringify(tables)}) store.exec(statement);
		store.exec("INSERT INTO documents VALUES (5, 'lineage.memory', 0, '', 'conversation', 1, 1, NULL, '{}')");
		const write = store.prepare("INSERT INTO document_revisions VALUES (5, ?, ?, 1, ?)");
		write.run(1, "base", ${JSON.stringify(JSON.stringify(memory))});
		store.exec("PRAGMA wal_checkpoint(TRUNCATE)");
		write.run(2, "delta", ${JSON.stringify(JSON.stringify([["s", ["memories", "tabs", "line"], "Tabs, never spaces"]]))});
		process.stdin.on("data", () => { store.close(); process.exit(); });
		console.log("ready");`;
	app = spawn(process.execPath, ["-e", code], { stdio: ["pipe", "pipe", "inherit"] });
	await once(app.stdout!, "data");
	return app;
}

/** Everything in the store's folder, as somebody else sees it. */
const seen = () =>
	readdirSync(home).map((name) => {
		const { ino, size, mtimeNs, ctimeNs } = statSync(join(home, name), { bigint: true });
		return [
			name,
			ino,
			size,
			mtimeNs,
			ctimeNs,
			createHash("sha256")
				.update(readFileSync(join(home, name)))
				.digest("hex"),
		].join(" ");
	});

const CACHE = "cache/ultimate-adopt";
function adopt(...args: string[]) {
	const env = { ...process.env, HOME: folder, XDG_CACHE_HOME: join(folder, "cache") };
	return spawnSync(process.execPath, [join(import.meta.dirname, "../adopt.ts"), ...args], { env, encoding: "utf8" });
}

function changesNothing(...files: string[]) {
	for (const name of readdirSync(home)) chmodSync(join(home, name), 0o400);
	chmodSync(home, 0o500);
	const before = seen();
	assert.deepEqual(readdirSync(home), files);
	const { stdout, stderr } = adopt("memories", "shop");
	assert.match(stdout, /tabs \[decision\] Tabs, never spaces/, stderr);
	assert.deepEqual(seen(), before);
	assert.deepEqual(readdirSync(join(folder, CACHE)), []);
}

it("changes nothing in or beside an old store: its app running, crashed and stopped", async () => {
	const all = ["project.json", "state.sqlite", "state.sqlite-shm", "state.sqlite-wal"];
	const running = await appRuns();
	changesNothing(...all);
	running.kill("SIGKILL");
	await once(running, "exit");
	changesNothing(...all);

	chmodSync(home, 0o700);
	for (const name of readdirSync(home)) if (name.startsWith("state")) rmSync(join(home, name));
	const stopped = await appRuns();
	stopped.stdin!.write("end");
	await once(stopped, "exit");
	changesNothing("project.json", "state.sqlite");
});

it("stops at a store version it doesn't know", async () => {
	await appRuns(4);
	const { stdout, stderr, status } = adopt("memories", "shop");
	assert.deepEqual([stdout, status], ["", 1]);
	assert.match(stderr, /has version 4/);
	assert.equal(existsSync(join(folder, CACHE)) && readdirSync(join(folder, CACHE)).length, 0);
});
