// What keeps a person's Pi Roam safe when `ultimate` patches it: the original stays as it was, whatever stops the command, and
// nobody loses the copy they run from. On a made-up install of a few files; `check.sh` runs it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { contents, digest, sha256 } from "./builds.mjs";
import { buildOf, clean, current, installOf, make, NoPatches, originalOf, switchTo, wanted } from "./patches.mjs";

const BUILD = "202601010000";
/** Stands for Pi Roam's command: starts, lists one plugin, stops. `$1` of `start` in a copy told to hang never ends. */
const COMMAND = `#!/bin/sh
self=$(dirname "$0")/..
case $1 in
start) [ ! -e "$self/node_modules/hangs" ] || exec sleep 60; [ ! -e "$self/node_modules/broken" ] || { echo broken >&2; exit 1; } ;;
plugin) echo '{"plugins":[{"name":"pi.one","switch":{"on":true},"state":"loaded"}]}' ;;
esac
`;
let home;
let install;
let command;
let sets;
let before;

const write = (path, text) => {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, text);
};
/** Everything in pi.dev's folder. */
const all = () => digest(contents(install.root));
/** A set that changes one file, adds one and removes one. */
function makeSet(added = "node_modules/new.js") {
	const original = join(install.builds, BUILD);
	const known = contents(original);
	const after = new Map(known).set("node_modules/a.js", sha256("patched")).set(added, sha256("new"));
	after.delete("node_modules/old.js");
	const files = Object.fromEntries(["node_modules/a.js", added, "node_modules/old.js"].map((path) => [path, { before: known.get(path) ?? null, after: after.get(path) ?? null }]));
	write(join(sets, BUILD, "files/node_modules/a.js"), "patched");
	write(join(sets, BUILD, "files", added), "new");
	write(join(sets, BUILD, "set.json"), JSON.stringify({ build: BUILD, before: digest(known), after: digest(after), files }));
}

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "patches-test-"));
	sets = join(home, "sets");
	// With a space in it, as on a Mac.
	const root = join(home, "Application Support/install");
	const build = join(root, "pi-roam", BUILD);
	write(join(build, "node_modules/a.js"), "original");
	write(join(build, "node_modules/old.js"), "old");
	write(join(build, "bin/pi-roam"), COMMAND);
	chmodSync(join(build, "bin/pi-roam"), 0o755);
	symlinkSync(`pi-roam/${BUILD}`, join(root, "current"));
	command = join(home, "pi-roam");
	symlinkSync(join(root, "current/bin/pi-roam"), command);
	install = installOf(command);
	makeSet();
	before = all();
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

it("patches a copy, changes nothing the second time, and leaves the original as it was", async () => {
	const copy = wanted(install, sets);
	await make(install, copy);
	switchTo(install, copy.name);
	assert.equal(current(install), copy.name);
	assert.equal(digest(contents(join(install.builds, copy.name))), copy.set.after);
	const patched = all();
	assert.equal(wanted(install, sets).name, copy.name);
	await make(install, wanted(install, sets));
	clean(install);
	assert.equal(all(), patched);
	switchTo(install, originalOf(copy.name));
	// The build an update left stays for `ultimate back`, until the next update.
	assert.deepEqual(clean(install, [copy.name]), { removed: [], inUse: [] });
	assert.deepEqual(clean(install), { removed: [copy.name], inUse: [] });
	assert.equal(all(), before);
});

it("changes nothing where a file is not as we know it, or the copy doesn't start", async () => {
	write(join(install.builds, BUILD, "node_modules/other.js"), "somebody's");
	const changed = all();
	await assert.rejects(make(install, wanted(install, sets)), NoPatches);
	assert.equal(all(), changed);
	rmSync(join(install.builds, BUILD, "node_modules/other.js"));
	makeSet("node_modules/broken");
	await assert.rejects(make(install, wanted(install, sets)), /doesn't start on this machine \(broken\)/);
	assert.equal(all(), before);
});

it("knows only pi.dev's folder, as it is today", () => {
	assert.equal(wanted(install, join(home, "none")), undefined);
	const npm = join(home, "npm");
	symlinkSync("../lib/node_modules/@earendil-works/pi-roam/dist/pi-roam.js", npm);
	assert.throws(() => installOf(npm), /from npm/);
	rmSync(join(install.root, "current"));
	symlinkSync("builds/new", join(install.root, "current"));
	assert.throws(() => installOf(command), NoPatches);
});

it("keeps a copy that something still runs from, by whatever path, and only that install's", async () => {
	const { name } = wanted(install, sets);
	const cleanedWhile = async (builds) => {
		await make(install, wanted(install, sets));
		const pi = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", join(builds, name, "node_modules/server.js")]);
		try {
			return { ...clean(install), runs: buildOf(install, pi.pid) };
		} finally {
			pi.kill();
			await new Promise((resolve) => pi.once("exit", resolve));
		}
	};
	symlinkSync(install.root, join(home, "a link"));
	const another = join(home, "another install/pi-roam");
	mkdirSync(join(another, name), { recursive: true });
	assert.deepEqual(await cleanedWhile(install.builds), { removed: [], inUse: [name], runs: name });
	assert.deepEqual(await cleanedWhile(join(home, "a link/pi-roam")), { removed: [], inUse: [name], runs: name });
	assert.deepEqual(await cleanedWhile(join(home, "gone/pi-roam")), { removed: [], inUse: [name], runs: undefined });
	assert.deepEqual(await cleanedWhile(another), { removed: [name], inUse: [], runs: undefined });
	assert.equal(all(), before);
});

it("cleans up after a run that was killed", async () => {
	makeSet("node_modules/hangs");
	const run = `import { installOf, make, wanted } from ${JSON.stringify(join(import.meta.dirname, "patches.mjs"))};
		const install = installOf(${JSON.stringify(command)}); await make(install, wanted(install, ${JSON.stringify(sets)}));`;
	const child = spawn(process.execPath, ["--input-type=module", "-e", run], { detached: true, stdio: "ignore" });
	const staging = join(install.root, `.staging-${child.pid}`);
	for (const end = Date.now() + 10_000; !existsSync(join(staging, "home")) && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 20));
	const trial = readlinkSync(join(staging, "home"));
	process.kill(-child.pid, "SIGKILL");
	await new Promise((resolve) => child.once("exit", resolve));
	assert.equal(current(install), BUILD);
	symlinkSync("pi-roam/none", join(install.root, `current.new.${child.pid}`));
	// Killed later, once the finished copy had moved to its place.
	const later = join(install.root, `.staging-${child.pid}`.replace(/\d$/, (last) => `${last}0000000`));
	mkdirSync(later);
	symlinkSync(join(home, "gone"), join(later, "home"));
	clean(install);
	assert.equal(existsSync(trial), false);
	assert.deepEqual(readdirSync(install.root).sort(), ["current", "pi-roam"]);
	assert.equal(all(), before);
});
