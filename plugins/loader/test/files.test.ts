// What the loader does on files alone: its copies of the stores, and which packages a lock file asks for.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, it } from "node:test";
import { copyStores, dropOldCopies, KEPT } from "../copies.ts";
import { needsInstall, reasonOf } from "../packages.ts";

let base: string;
beforeEach(() => {
	base = mkdtempSync(join(tmpdir(), "ultimate-loader-"));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

it("copies a store that is being written, and drops only copies of its own", async () => {
	const data = join(base, "data");
	const into = join(base, "copies");
	mkdirSync(join(data, "server"), { recursive: true });
	mkdirSync(join(into, "kept-by-hand"), { recursive: true });
	const store = new DatabaseSync(join(data, "server/store.sqlite"));
	store.exec("PRAGMA journal_mode = WAL; CREATE TABLE rows (text TEXT)");
	const insert = store.prepare("INSERT INTO rows VALUES (?)");
	for (let row = 0; row < 5_000; row++) insert.run("x".repeat(4_000));
	const writing = setInterval(() => insert.run("more"), 1);
	try {
		let copy = "";
		for (let made = 0; made <= KEPT; made++) copy = await copyStores(data, into, "0123456789", () => {});
		// All of them until the load is certain: one that is called off then takes back only its own.
		assert.equal(readdirSync(into).length, KEPT + 2);
		await dropOldCopies(into);
		assert.equal(readdirSync(into).length, KEPT + 1);
		assert.ok(existsSync(join(into, "kept-by-hand")));
		assert.equal(statSync(join(copy, "server/store.sqlite")).mode & 0o777, 0o600);
		const read = new DatabaseSync(join(copy, "server/store.sqlite"), { readOnly: true });
		assert.ok((read.prepare("SELECT count(*) AS rows FROM rows").get()?.rows as number) >= 5_000);
		read.close();
	} finally {
		clearInterval(writing);
		store.close();
	}
});

it("tells by the lock file what is missing, and why npm failed without what is secret in it", async () => {
	const folder = join(base, "compared");
	const lock = (packages: Record<string, unknown>) => JSON.stringify({ lockfileVersion: 3, packages });
	const write = (file: string, packages: Record<string, unknown>) => writeFileSync(join(folder, file), lock(packages));
	mkdirSync(join(folder, "node_modules"), { recursive: true });
	const a = { version: "1.0.0", resolved: "file:../a.tgz", integrity: "sha512-a" };
	const own = { "": { version: "1.0.0" }, "plugins/x": { version: "1.0.0" } };
	const foreign = { "node_modules/mac": { version: "1.0.0", integrity: "sha512-m", optional: true } };
	write("package-lock.json", { ...own, ...foreign, "node_modules/a": a });
	assert.ok(await needsInstall(folder));
	write("node_modules/.package-lock.json", { "node_modules/a": { ...a, resolved: "file:../../a.tgz" } });
	assert.ok(!(await needsInstall(folder)));
	write("node_modules/.package-lock.json", { "node_modules/a": { ...a, integrity: "sha512-b" } });
	assert.ok(await needsInstall(folder));
	// A lock file without checksums; npm's record always has one.
	write("package-lock.json", { "node_modules/a": { version: "1.0.0", resolved: "file:../a.tgz" } });
	assert.ok(!(await needsInstall(folder)));
	write("node_modules/.package-lock.json", { "node_modules/a": a, "node_modules/b": a });
	assert.ok(await needsInstall(folder));

	const reason = reasonOf(
		[
			"npm error code E401",
			"npm error 401 Unauthorized - GET https://me:hunter2@registry.example/a?token=hunter2 - authToken: hunter2",
			"npm error A complete log of this run can be found in: /home/me/.npm/x.log",
		].join("\n"),
	);
	assert.deepEqual(reason, ["code E401", "401 Unauthorized - GET https://registry.example/a - authToken: …"]);
});
