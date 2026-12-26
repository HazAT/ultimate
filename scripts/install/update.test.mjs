// What keeps a person's Pi safe when `ultimate update` runs: the data is copied before anything changes, `back` finds Pi Roam and
// Ultimate as they were, `back --data` the stores too, and an update cut off carries on. On a made-up Pi: Pi Roam's command,
// pi.dev's installer and `ultimate.mjs` are stand-ins, the releases commits of a repository in a temporary folder; `check.sh` runs it.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, it } from "node:test";

const OLD = "202601010000";
const NEW = "202601020000";
const PATCHED = `${OLD}-ultimate-aaaaaaaa`;

/** Pi Roam's command: says where its folders are, that our plugin runs, and notes what else it was asked. */
const ROAM = `#!/bin/sh
case $1 in
paths) printf '{"data":"%s","state":"%s"}\\n' "$FAKE/data" "$FAKE/state" ;;
plugin) echo '{"plugins":[{"name":"ultimate.agent","switch":{"on":true},"state":"loaded"}]}' ;;
status) exit 1 ;;
*) echo "$1" >>"$FAKE/asked" ;;
esac
`;
/** pi.dev's installer: the channel's build becomes current, the one before previous, and every other build goes, as its prune does. */
const INSTALLER = `#!/bin/sh
set -eu
root=$FAKE/install
build=$(sed -n 's/.*"build": "\\([0-9]*\\)".*/\\1/p' "\${PI_INSTALLER_DL_BASE#file://}/pi-roam/stable/manifest.json")
old=$(readlink "$root/current")
[ -d "$root/pi-roam/$build" ] || cp -r "$root/$old" "$root/pi-roam/$build"
ln -sfn "$old" "$root/previous"
ln -sfn "pi-roam/$build" "$root/current"
for at in "$root"/pi-roam/*; do case "pi-roam/\${at##*/}" in "pi-roam/$build" | "$old") ;; *) rm -rf "$at" ;; esac; done
`;
/** `ultimate.mjs`: notes that it ran, and patches the build that is current. With a file \`hang\` it hangs once, to be cut off. */
const ULTIMATE = `import { appendFileSync, cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { current, installOf, originalOf, switchTo } from "./patches.mjs";
const fake = process.env.FAKE;
const { version } = JSON.parse(readFileSync(new URL("release.json", import.meta.url)));
appendFileSync(join(fake, "asked"), \`ultimate \${version}\\n\`);
if (existsSync(join(fake, "hang"))) {
	rmSync(join(fake, "hang"));
	await new Promise(() => setInterval(() => {}, 1000));
}
const install = installOf(process.env.PI_ROAM);
const copy = \`\${originalOf(current(install))}-ultimate-aaaaaaaa\`;
if (!existsSync(join(install.builds, copy))) cpSync(join(install.builds, originalOf(copy)), join(install.builds, copy), { recursive: true });
switchTo(install, copy);
`;

let fake;
let env;
let checkout;

const write = (path, text, mode = 0o644) => {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, text, { mode });
};
const git = (at, ...args) => execFileSync("git", ["-C", at, ...args], { encoding: "utf8", env: { ...process.env, ...env } }).trim();
/** A release: our command as it is now, the stand-ins, its number, and a patch set for the new build. */
function release(source, version) {
	for (const part of ["update", "patches", "builds"]) copyFileSync(join(import.meta.dirname, `${part}.mjs`), join(source, `${part}.mjs`));
	write(join(source, "ultimate.mjs"), ULTIMATE);
	write(join(source, "release.json"), JSON.stringify({ version }));
	write(join(source, "patches", NEW, "set.json"), "{}");
	git(source, "add", "--all");
	git(source, "commit", "--quiet", "--message", `Ultimate ${version}`);
	git(source, "push", "--quiet", "origin", "HEAD:roam-release");
	return git(source, "rev-parse", "HEAD");
}
function store(path, value) {
	mkdirSync(join(path, ".."), { recursive: true });
	const database = new DatabaseSync(path);
	database.exec("CREATE TABLE IF NOT EXISTS t (value)");
	database.exec("DELETE FROM t");
	database.prepare("INSERT INTO t VALUES (?)").run(value);
	database.close();
}
const valueIn = (path) => {
	const database = new DatabaseSync(path, { readOnly: true });
	try {
		return database.prepare("SELECT value FROM t").get().value;
	} finally {
		database.close();
	}
};
/** Runs the command in this test's process tree; its exit code and words. `detached`: in a group of its own, to be killed. */
function ultimate(args, { detached = false } = {}) {
	const child = spawn(process.execPath, [join(checkout, "update.mjs"), ...args], { env: { ...process.env, ...env }, detached, stdio: ["ignore", "pipe", "pipe"] });
	let said = "";
	for (const out of [child.stdout, child.stderr]) out.setEncoding("utf8").on("data", (part) => (said += part));
	const ended = new Promise((resolve) => child.once("close", (code) => resolve({ code, said })));
	return Object.assign(ended, { child });
}
const journal = () => JSON.parse(readFileSync(join(fake, "state/ultimate-update/journal.json"), "utf8"));
const currentBuild = () => readlinkSync(join(fake, "install/current")).replace("pi-roam/", "");

let olderCommit;
let newerCommit;

beforeEach(() => {
	fake = mkdtempSync(join(tmpdir(), "update-test-"));
	env = {
		FAKE: fake,
		PI_ROAM: join(fake, "pi-roam"),
		PI_INSTALLER_DL_BASE: `file://${fake}/dl`,
		ULTIMATE_PI_INSTALLER: `file://${fake}/install.sh`,
		ULTIMATE_UPDATE_HERE: "1",
		GIT_AUTHOR_NAME: "test",
		GIT_AUTHOR_EMAIL: "test@example.invalid",
		GIT_COMMITTER_NAME: "test",
		GIT_COMMITTER_EMAIL: "test@example.invalid",
	};
	for (const build of [OLD, PATCHED]) write(join(fake, "install/pi-roam", build, "bin/pi-roam"), ROAM, 0o755);
	symlinkSync(`pi-roam/${PATCHED}`, join(fake, "install/current"));
	symlinkSync(join(fake, "install/current/bin/pi-roam"), join(fake, "pi-roam"));
	write(join(fake, "install.sh"), INSTALLER);
	write(join(fake, "dl/pi-roam/stable/manifest.json"), `{\n\t"build": "${NEW}"\n}\n`);
	store(join(fake, "data/server/store.sqlite"), "before");
	store(join(fake, "data/workers/one/store.sqlite"), "before");

	execFileSync("git", ["init", "--quiet", "--bare", join(fake, "origin.git")]);
	const source = join(fake, "source");
	execFileSync("git", ["init", "--quiet", "--initial-branch", "roam-release", source]);
	git(source, "remote", "add", "origin", join(fake, "origin.git"));
	olderCommit = release(source, "2026.1.0");
	// As the command `ultimate` installs it.
	checkout = join(fake, "ultimate");
	execFileSync("git", ["clone", "--quiet", "--depth", "1", "--branch", "roam-release", `file://${fake}/origin.git`, checkout]);
	newerCommit = release(source, "2026.1.1");
});
afterEach(() => rmSync(fake, { recursive: true, force: true }));

it("copies the data first, and goes back to Pi Roam, Ultimate and the data as they were", async () => {
	const updated = await ultimate(["update"]);
	assert.equal(updated.code, 0, updated.said);
	const after = journal();
	assert.equal(after.outcome, "updated", after.summary);
	assert.deepEqual(after.from, { build: PATCHED, commit: olderCommit, version: "2026.1.0" });
	assert.deepEqual(after.to, { build: NEW, commit: newerCommit, version: "2026.1.1" });
	assert.equal(git(checkout, "rev-parse", "HEAD"), newerCommit);
	assert.equal(currentBuild(), `${NEW}-ultimate-aaaaaaaa`);
	// The installer took the original build along, as pi.dev's does; the copy it left is what `back` goes to.
	assert.deepEqual(readdirSync(join(fake, "install/pi-roam")).sort(), [PATCHED, NEW, `${NEW}-ultimate-aaaaaaaa`].sort());
	assert.equal(valueIn(join(after.copy, "server/store.sqlite")), "before");
	assert.equal(valueIn(join(after.copy, "workers/one/store.sqlite")), "before");

	store(join(fake, "data/server/store.sqlite"), "since");
	store(join(fake, "data/workers/two/store.sqlite"), "since");
	const back = await ultimate(["back"]);
	assert.equal(back.code, 0, back.said);
	assert.equal(journal().outcome, "back", journal().summary);
	assert.equal(currentBuild(), PATCHED);
	assert.equal(git(checkout, "rev-parse", "HEAD"), olderCommit);
	assert.equal(valueIn(join(fake, "data/server/store.sqlite")), "since");

	const withData = await ultimate(["back", "--data"]);
	assert.equal(withData.code, 0, withData.said);
	const { outcome, summary, aside } = journal();
	assert.equal(outcome, "back", summary);
	assert.equal(valueIn(join(fake, "data/server/store.sqlite")), "before");
	assert.equal(existsSync(join(fake, "data/workers/two/store.sqlite")), false);
	assert.equal(valueIn(join(aside, "server/store.sqlite")), "since");
	assert.equal(valueIn(join(aside, "workers/two/store.sqlite")), "since");
	assert.match(readFileSync(join(fake, "asked"), "utf8"), /stop\n(.|\n)*start\n/);

	// Forward again from there.
	const again = await ultimate(["update"]);
	assert.equal(again.code, 0, again.said);
	assert.equal(journal().outcome, "updated", journal().summary);
	assert.equal(git(checkout, "rev-parse", "HEAD"), newerCommit);
});

it("refuses before it touches anything, and carries on after it was cut off", async () => {
	const refused = await ultimate(["update", "--ultimate", "2026.1.5"]);
	assert.equal(refused.code, 1);
	assert.match(refused.said, /isn't the newest release any more: 2026\.1\.1 is/);
	assert.equal(existsSync(join(fake, "state/ultimate-update/journal.json")), false);
	assert.equal(currentBuild(), PATCHED);
	assert.equal(git(checkout, "rev-parse", "HEAD"), olderCommit);

	write(join(fake, "hang"), "");
	const cut = ultimate(["update"], { detached: true });
	for (const end = Date.now() + 20_000; !readFileSync(join(fake, "asked"), { flag: "a+", encoding: "utf8" }).includes("ultimate"); ) {
		assert.ok(Date.now() < end, "it never got to `ultimate`");
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	process.kill(-cut.child.pid, "SIGKILL");
	await cut;
	assert.equal(journal().outcome, null);
	assert.equal(journal().step, "ultimate");

	const carried = await ultimate(["update"]);
	assert.equal(carried.code, 0, carried.said);
	assert.match(carried.said, /cut off at "ultimate": it carries on/);
	assert.equal(journal().outcome, "updated", journal().summary);
	assert.equal(currentBuild(), `${NEW}-ultimate-aaaaaaaa`);
	assert.equal(readdirSync(join(fake, "state/ultimate-update/copies")).length, 1);
});
