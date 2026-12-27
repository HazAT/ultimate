// A store of ours that loaded and then refused its stored tables was only a line in the server's log: the loader reads it.
import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { git } from "../../shared/git.ts";
import { changedAt, failedObjects, loadedAnew, reachesObjects } from "../objects.ts";

const line = (at: Date, from: string, object: string, kind = "broken") =>
	`${at.toISOString()} ${from}: ${JSON.stringify({ kind: "activation_failed", object, failure: { kind, error: `unavailable: ${object}: refused` } })}\n`;

it("finds objects of our plugins that failed to start, until their plugin is loaded anew", async () => {
	const dir = await mkdtemp(join(tmpdir(), "loader-objects-"));
	try {
		const log = join(dir, "server.log");
		const ours = new Map([
			["ultimate.ask", async () => 0],
			["ultimate.ask.more", async () => 0],
		]);
		const now = new Date();
		const before = new Date(Date.now() - process.uptime() * 1_000 - 60_000);
		await writeFile(
			log,
			[
				line(before, "pi-roam: host", "ultimate.ask.old-store"),
				line(now, "pi-roam: host", "ultimate.ask.todo-store"),
				line(now, "pi-roam worker abc", "ultimate.ask.more.followed(1)"),
				line(now, "pi-roam: host", "ultimate.ask.retried", "transient"),
				line(now, "pi-roam: host", "pi.sessions.store"),
			].join(""),
		);
		const found = await failedObjects(log, ours);
		assert.deepEqual(
			found.map(({ object, plugin, where }) => [object, plugin, where]),
			[
				["ultimate.ask.todo-store", "ultimate.ask", "server"],
				["ultimate.ask.more.followed", "ultimate.ask.more", "session"],
			],
		);
		assert.equal(found[0]!.error, "refused");
		loadedAnew(["ultimate.ask"]);
		assert.deepEqual(
			(await failedObjects(log, ours)).map(({ object }) => object),
			["ultimate.ask.more.followed"],
		);
		// Still broken after the load: it says so again.
		await appendFile(log, line(new Date(Date.now() + 1), "pi-roam: host", "ultimate.ask.todo-store"));
		assert.equal((await failedObjects(log, ours)).length, 2);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

it("counts a plugin loaded anew only where the change reaches its server or session code", async () => {
	const dir = await mkdtemp(join(tmpdir(), "loader-reach-"));
	try {
		const plugin = join(dir, "bar");
		await mkdir(plugin);
		await mkdir(join(dir, "shared"));
		await writeFile(join(plugin, "server.ts"), 'import { a } from "./store.ts";\n');
		await writeFile(join(plugin, "store.ts"), 'export { b } from "../shared/b.ts";\n');
		await writeFile(join(plugin, "web.tsx"), 'import { m } from "./messages.ts";\n');
		const reaches = (path: string) => reachesObjects(plugin, new Set([join(dir, path)]));
		assert.equal(await reaches("bar/store.ts"), true);
		assert.equal(await reaches("shared/b.ts"), true);
		assert.equal(await reaches("bar/messages.ts"), false);
		assert.equal(await reaches("bar/web.tsx"), false);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

it("leaves out what failed before a load that changed the plugin's objects, also when this plugin forgot that load", async () => {
	const dir = await mkdtemp(join(tmpdir(), "loader-mended-"));
	try {
		const repo = join(dir, "repo");
		const plugin = join(repo, "ask");
		await mkdir(plugin, { recursive: true });
		const commit = async (file: string, text: string) => {
			await writeFile(join(plugin, file), text);
			await git(repo, ["add", "-A"]);
			await git(repo, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", file]);
			return git(repo, ["rev-parse", "HEAD"]);
		};
		await git(repo, ["init", "-q", "-b", "roam"]);
		await writeFile(join(plugin, "server.ts"), 'import { s } from "./store.ts";\n');
		await commit("store.ts", "export const s = 1;\n");
		const log = join(dir, "server.log");
		const old = new Date();
		await writeFile(log, line(old, "pi-roam: host", "ultimate.ask.todo-store"));
		await new Promise((done) => setTimeout(done, 1_100));
		// The mend lands and is loaded; a change of its page alone after it starts nothing again.
		await commit("store.ts", "export const s = 2;\n");
		const loaded = await commit("web.tsx", "export {};\n");
		const mended = await changedAt(repo, "roam", loaded, plugin);
		assert.ok(mended > old.getTime() && mended <= Date.now(), "the move to the mend, by the branch's record");
		const ours = new Map([["ultimate.ask", () => changedAt(repo, "roam", loaded, plugin)]]);
		assert.deepEqual(await failedObjects(log, ours), []);
		// It fails again after that load: it says so.
		await appendFile(log, line(new Date(Date.now() + 1_000), "pi-roam: host", "ultimate.ask.todo-store"));
		assert.deepEqual(
			(await failedObjects(log, ours)).map(({ object }) => object),
			["ultimate.ask.todo-store"],
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
