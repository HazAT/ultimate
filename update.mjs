// `ultimate update` and `ultimate back`: Pi Roam of pi.dev and Ultimate to their newest, with a copy of the stored data first, and the
// way back to both as they were. A restart of Pi Roam ends every process it started, so the work runs on in a session of its own and
// notes each step in a journal before it begins it: run again, it carries on where it was cut off. The journal is read by the status
// bar too (`plugins/bar`). Plain JavaScript for any Node there is, no packages, as `ultimate.mjs`.
//
// usage: ultimate update [--pi-roam <build>] [--ultimate <version>] [--status] [--pi <name>]
//        ultimate back [--data] [--status] [--pi <name>]
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { buildOf, current, installOf, isCopy, NoPatches, originalOf, switchTo } from "./patches.mjs";

const OURS = dirname(fileURLToPath(import.meta.url));
/** pi.dev's installer and where it downloads from; both can point elsewhere for a trial. */
const INSTALLER = process.env.ULTIMATE_PI_INSTALLER ?? "https://pi.dev/roam/install.sh";
const DL = process.env.PI_INSTALLER_DL_BASE ?? "https://dl.earendil.com";
/** Set in the process that does the work, apart from whoever asked. */
const AT_WORK = "ULTIMATE_UPDATE_AT_WORK";
/** Set by a trial: the work is done in the process that was asked. */
const HERE = process.env.ULTIMATE_UPDATE_HERE === "1";
/** How many copies of the data stay. They hold the Pi's sign-ins. */
const KEPT = 2;

class Refusal extends Error {}
const say = (line) => console.log(line);

const { command, target, options } = parsed(process.argv.slice(2));

function parsed(args) {
	const command = args.shift();
	const target = [];
	const options = {};
	const valued = command === "update" ? ["--pi-roam", "--ultimate"] : [];
	const flags = command === "update" ? ["--status"] : ["--status", "--data"];
	while (args.length > 0) {
		const arg = args.shift();
		if (arg === "--pi" && args[0]) target.push(arg, args.shift());
		else if (valued.includes(arg) && args[0]) options[arg.slice(2)] = args.shift();
		else if (flags.includes(arg)) options[arg.slice(2)] = true;
		else {
			console.error(
				"usage: ultimate update [--pi-roam <build>] [--ultimate <version>] [--status] [--pi <name>]\n       ultimate back [--data] [--status] [--pi <name>]",
			);
			process.exit(2);
		}
	}
	return { command, target, options };
}

/** What Pi Roam said, without a sign-in link: the log is read by agents. */
const unsigned = (text) => text.replace(/\S*\/_pi-roam\/\S*/g, "(a sign-in link)");
function roam(...args) {
	const { status, stdout, stderr, error } = spawnSync(process.env.PI_ROAM, [...args, ...target], { encoding: "utf8" });
	if (error || status !== 0) throw new Error(`\`pi-roam ${args.join(" ")}\` failed: ${unsigned(`${stderr}${stdout}`).trim() || error?.message}`);
	return stdout;
}
const asked = (...args) => JSON.parse(roam(...args, "--json").trim().split("\n").at(-1));
/** Runs a command to its end, its words into the log without sign-in links; its exit code. */
function run(file, args, env = process.env) {
	return new Promise((resolve, reject) => {
		const child = spawn(file, args, { env, stdio: ["ignore", "pipe", "pipe"] });
		for (const out of [child.stdout, child.stderr]) out.setEncoding("utf8").on("data", (part) => process.stdout.write(unsigned(part)));
		child.once("error", reject).once("close", resolve);
	});
}
const git = (...args) => {
	const { status, stdout, stderr } = spawnSync("git", ["-C", OURS, ...args], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
	if (status !== 0) throw new Error(`\`git ${args.join(" ")}\` failed: ${stderr.trim()}`);
	return stdout.trim();
};
/** A release's number, or for one from before numbers the commit it is. */
function versionAt(commit) {
	try {
		return JSON.parse(git("show", `${commit}:release.json`)).version;
	} catch {
		return commit.slice(0, 7);
	}
}

/** The Pi's folders, and ours in its state folder: the journal, the log, the copies of the data. */
let paths;
let FOLDER;
let JOURNAL;
let LOG;
let COPIES;

const read = () => (existsSync(JOURNAL) ? JSON.parse(readFileSync(JOURNAL, "utf8")) : undefined);
/** A new file renamed over the old one, so a cut leaves one or the other whole. */
function write(journal) {
	mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
	writeFileSync(`${JOURNAL}.new`, `${JSON.stringify(journal, null, "\t")}\n`, { mode: 0o600, flush: true });
	renameSync(`${JOURNAL}.new`, JOURNAL);
}
const alive = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code === "EPERM";
	}
};
const isRunning = (journal) => journal !== undefined && journal.outcome === null && alive(journal.pid);

function pi() {
	try {
		return installOf(process.env.PI_ROAM);
	} catch (error) {
		if (error instanceof NoPatches) return undefined;
		throw error;
	}
}
/** The build the Pi runs from now; undefined when it doesn't run. */
function running(install) {
	const { status, stdout } = spawnSync(process.env.PI_ROAM, ["status", ...target], { encoding: "utf8" });
	return status === 0 ? buildOf(install, /^\s*pid\s+(\d+)$/m.exec(stdout)?.[1]) : undefined;
}
async function get(url) {
	if (url.startsWith("file://")) return readFileSync(fileURLToPath(url), "utf8");
	const answer = await fetch(url, { signal: AbortSignal.timeout(60_000) });
	if (!answer.ok) throw new Error(`${url} answers ${answer.status}`);
	return answer.text();
}
/** The newest build of the channel pi.dev's installer follows here. */
async function newestBuild(install) {
	const [channel = "stable"] = existsSync(join(install.root, "channel")) ? readFileSync(join(install.root, "channel"), "utf8").split(/\s+/) : [];
	return JSON.parse(await get(`${DL}/pi-roam/${channel}/manifest.json`)).build;
}

/** The newest release of the branch this checkout follows, fetched; its commit. Without `--depth`, as `git pull` does: the new one is a child of what is here. */
function fetchNewest() {
	const branch = git("rev-parse", "--abbrev-ref", "HEAD");
	const remote = git("config", `branch.${branch}.remote`);
	git("fetch", "--quiet", remote, branch);
	return git("rev-parse", "FETCH_HEAD");
}

/** What an update would do, or why not; refuses before anything is touched. */
async function plan() {
	if (git("status", "--porcelain") !== "") throw new Refusal(`${OURS} has changes of yours. Keep them elsewhere, then run this again.`);
	const head = git("rev-parse", "HEAD");
	const newest = fetchNewest();
	const version = versionAt(newest);
	if (options.ultimate !== undefined && options.ultimate !== version)
		throw new Refusal(`Ultimate ${options.ultimate} isn't the newest release any more: ${version} is. Check again.`);
	const install = pi();
	const notes = [];
	let build;
	if (install === undefined) {
		if (options["pi-roam"] !== undefined) throw new Refusal("this Pi Roam wasn't installed by pi.dev's installer, so this command doesn't update it.");
	} else {
		const now = originalOf(current(install));
		const latest = await newestBuild(install);
		if (options["pi-roam"] !== undefined && options["pi-roam"] !== latest)
			throw new Refusal(`Pi Roam ${options["pi-roam"]} isn't the newest build any more: ${latest} is. Check again.`);
		if (latest > now) {
			// A build none of our releases has patches for isn't offered: Ultimate would run without them.
			if (spawnSync("git", ["-C", OURS, "cat-file", "-e", `${newest}:patches/${latest}/set.json`]).status === 0) build = latest;
			else if (options["pi-roam"] !== undefined) throw new Refusal(`no release of Ultimate fits Pi Roam ${latest} yet. Try again later.`);
			else notes.push(`Pi Roam ${latest} waits for a release of Ultimate that fits it.`);
		}
	}
	return { head, newest: newest === head ? undefined : newest, version, install, build, notes };
}

/** Has another process do the work, apart from whoever asked: in a session of its own, so a restart of Pi Roam doesn't end it. */
function detach(journal) {
	if (HERE) return work(journal);
	const log = openSync(LOG, "a", 0o600);
	const child = spawn(process.execPath, [fileURLToPath(import.meta.url), command, ...target], {
		detached: true,
		stdio: ["ignore", log, log],
		env: { ...process.env, [AT_WORK]: "1" },
	});
	child.unref();
	// Until it has noted itself, the journal names this process, which is about to end: nobody else may carry on meanwhile.
	for (const until = Date.now() + 10_000; read()?.pid !== child.pid && Date.now() < until; ) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
	say(`It goes on in the background and restarts Pi Roam, which cuts off agents at work for a moment. \`${join(OURS, "ultimate")} ${command} --status\` says how it stands; the log is ${LOG}.`);
}

/** The person or the bar asks how it stands. */
function status() {
	const journal = read();
	if (journal === undefined) return say("No update was made with this command yet.");
	say(JSON.stringify(journal, null, "\t"));
	if (journal.outcome === null) say(isRunning(journal) ? "It runs." : `It was cut off at "${journal.step}". \`${join(OURS, "ultimate")} ${journal.command}\` carries on.`);
	if (existsSync(LOG)) say(`\nThe end of ${LOG}:\n${readFileSync(LOG, "utf8").split("\n").slice(-20).join("\n")}`);
}

async function update() {
	const before = read();
	if (isRunning(before)) throw new Refusal(`${before.command === "back" ? "Going back" : "An update"} runs already. \`${join(OURS, "ultimate")} update --status\` says how it stands.`);
	if (before !== undefined && before.outcome === null) {
		say(`The ${before.command} before was cut off at "${before.step}": it carries on, with what it was asked then.`);
		write({ ...before, pid: process.pid });
		return detach(read());
	}
	const { head, newest, version, install, build, notes } = await plan();
	for (const note of notes) say(note);
	const from = install && current(install);
	if (newest === undefined && build === undefined) return say(`Nothing to update: Ultimate ${versionAt(head)}${from ? ` and Pi Roam ${originalOf(from)} are` : " is"} the newest.`);
	const journal = {
		command: "update",
		step: "copy",
		pid: process.pid,
		started: new Date().toISOString(),
		from: { build: from ?? null, commit: head, version: versionAt(head) },
		to: { build: build ?? null, commit: newest ?? head, version },
		// Somebody who left out the patches, where there were some for this build, keeps them out.
		withoutPatches: from !== undefined && !isCopy(from) && existsSync(join(OURS, "patches", from, "set.json")),
		copy: null,
		outcome: null,
		summary: null,
	};
	write(journal);
	writeFileSync(LOG, "", { mode: 0o600 });
	say(`Updating ${changes(journal)}.`);
	return detach(journal);
}

/** Where it goes back to, in words: a patched copy by the build it was made of. */
const wayBack = ({ from, data }) =>
	`${[from.build && `Pi Roam ${originalOf(from.build)}`, `Ultimate ${from.version}`].filter(Boolean).join(" and ")}${data ? ", with the data from before the update" : ""}`;
const changes = ({ from, to }) =>
	[to.build && to.build !== originalOf(from.build) && `Pi Roam ${originalOf(from.build)} → ${to.build}`, to.commit !== from.commit && `Ultimate ${from.version} → ${to.version}`]
		.filter(Boolean)
		.join(", ");

async function back() {
	const before = read();
	if (before === undefined) throw new Refusal("there was no update with this command, so there is nothing to go back to.");
	if (isRunning(before)) throw new Refusal(`${before.command === "back" ? "Going back" : "An update"} runs. \`${join(OURS, "ultimate")} update --status\` says how it stands.`);
	if (before.outcome === null && before.command === "back") {
		say(`Going back was cut off at "${before.step}": it carries on.`);
		write({ ...before, pid: process.pid });
		return detach(read());
	}
	if (options.data && (before.copy === null || !existsSync(before.copy))) throw new Refusal("there is no copy of the data from before the update.");
	const { aside, ...was } = before;
	const journal = { ...was, command: "back", step: "back", pid: process.pid, data: options.data === true, outcome: null, summary: null, began: new Date().toISOString() };
	write(journal);
	say(`Going back to ${wayBack(journal)}.`);
	return detach(journal);
}

/** The work itself; each step can be begun again. */
async function work(journal) {
	const keep = (facts) => write(Object.assign(journal, facts));
	keep({ pid: process.pid });
	const time = () => new Date().toISOString().slice(11, 19);
	const step = (name, words) => {
		keep({ step: name });
		say(`${time()} ${words}`);
	};
	try {
		if (journal.command === "back") await goBack(journal, step);
		else await goForward(journal, step);
		const ran = plugins();
		const words = journal.command === "back" ? `Back at ${wayBack(journal)}` : `Updated ${changes(journal)}`;
		keep({ step: "done", outcome: journal.command === "back" ? "back" : "updated", summary: `${words}. ${ran}`, ended: new Date().toISOString() });
	} catch (error) {
		const again = `${join(OURS, "ultimate")} back${journal.data ? " --data" : ""}`;
		const way = journal.command === "back" ? ` Pi Roam may be stopped: \`${again}\` tries again.` : ` \`${join(OURS, "ultimate")} back\` goes back to how it was.`;
		keep({ outcome: "failed", summary: `${journal.command === "back" ? "Going back" : "The update"} failed at "${journal.step}": ${error.message}.${way}`, ended: new Date().toISOString() });
	}
	say(`${time()} ${journal.summary}`);
}

/** In words, which of our plugins run; throws when some don't. */
function plugins() {
	const own = asked("plugin", "list").plugins.filter(({ name, switch: now }) => name.startsWith("ultimate.") && now.on);
	const failing = own.filter(({ state }) => state !== "loaded");
	if (failing.length > 0) throw new Error(`these plugins don't run: ${failing.map(({ name, state }) => `${name} (${state})`).join(", ")}`);
	return `${own.length} plugins run.`;
}

/** Runs `ultimate.mjs` of the checkout as it is now: it loads the plugins, makes the patched copy and restarts Pi Roam where needed. */
async function ultimate(journal) {
	const code = await run(process.execPath, [join(OURS, "ultimate.mjs"), ...(journal.withoutPatches ? ["--without-patches"] : []), ...target]);
	if (code !== 0) throw new Error("`ultimate` didn't end well: the log says why");
}

async function goForward(journal, step) {
	const { from, to } = journal;
	const install = pi();
	if (journal.step === "copy") {
		step("copy", "Copying the stored data…");
		if (journal.copy === null || !existsSync(journal.copy)) journal.copy = await copyStores(paths.data, COPIES, from.commit);
		journal.step = "pull";
	}
	if (journal.step === "pull") {
		step("pull", `Fetching Ultimate ${to.version}…`);
		if (git("rev-parse", "HEAD") !== to.commit) {
			if (spawnSync("git", ["-C", OURS, "cat-file", "-e", `${to.commit}^{commit}`]).status !== 0 && fetchNewest() !== to.commit)
				throw new Error(`Ultimate ${to.version} isn't the newest release any more. Check again`);
			git("merge", "--quiet", "--ff-only", to.commit);
		}
		journal.step = "pi-roam";
	}
	if (journal.step === "pi-roam") {
		if (to.build !== null && originalOf(current(install)) !== to.build) {
			step("pi-roam", `Installing Pi Roam ${to.build} with pi.dev's installer…`);
			if ((await newestBuild(install)) !== to.build) throw new Error(`Pi Roam ${to.build} isn't pi.dev's newest build any more. Check again`);
			const script = join(FOLDER, "install.sh");
			writeFileSync(script, await get(INSTALLER), { mode: 0o600 });
			const code = await run("sh", [script, "--yes"]);
			rmSync(script, { force: true });
			const now = originalOf(current(install));
			if (now !== to.build) {
				// It can't be told a build: what it brought instead stays aside, and Pi Roam as it was.
				if (now !== originalOf(from.build)) switchTo(install, from.build);
				throw new Error(code !== 0 ? `pi.dev's installer failed (${code})` : `pi.dev's installer brought ${now}, not ${to.build}. Check again`);
			}
		}
		journal.step = "ultimate";
	}
	if (journal.step === "ultimate") {
		step("ultimate", "Loading the plugins, patching Pi Roam and restarting it where needed…");
		await ultimate(journal);
		journal.step = "check";
	}
	step("check", "Looking at what runs…");
}

async function goBack(journal, step) {
	const { from } = journal;
	const install = pi();
	if (journal.step === "back") {
		if (journal.data) {
			// Noted first: run again, it goes on with the same.
			step("back", "Stopping Pi Roam…");
			write(Object.assign(journal, { aside: journal.aside ?? `${paths.data}.put-aside-${new Date().toISOString().replace(/[:.]/g, "-")}` }));
			roam("stop");
		}
		if (install !== undefined && from.build !== null && current(install) !== from.build) {
			say(`Pointing Pi Roam at ${from.build}…`);
			switchTo(install, from.build);
		}
		if (git("rev-parse", "HEAD") !== from.commit) {
			say(`Ultimate back to ${from.version}…`);
			git("reset", "--quiet", "--hard", from.commit);
		}
		if (journal.data) {
			putBack(journal.copy, paths.data, journal.aside);
			say(`The data from before the update is in place; what stood there lies in ${journal.aside}.`);
			roam("start");
		} else if (install !== undefined && running(install) !== undefined && running(install) !== current(install)) {
			say("Restarting Pi Roam…");
			if ((await run(process.env.PI_ROAM, ["restart", ...target])) !== 0) throw new Error("Pi Roam could not be restarted");
		}
	}
	step("ultimate", "Loading the plugins as they were…");
	await ultimate(journal);
	step("check", "Looking at what runs…");
}

/** The data's stores: the server's and each session's, by their folder in the data folder. */
function storesIn(data) {
	const sessions = existsSync(join(data, "workers")) ? readdirSync(join(data, "workers")).map((session) => join("workers", session)) : [];
	return ["server", ...sessions].filter((store) => existsSync(join(data, store, "store.sqlite")));
}

/**
 * Copies every store of the data folder into a new folder of `into`, each as it is at one moment, as `plugins/loader/copies.ts` does; its path.
 * Only a whole one gets its name. The last `KEPT` stay.
 */
async function copyStores(data, into, commit) {
	const made = join(into, `${new Date().toISOString().replace(/[:.]/g, "-")}-${commit.slice(0, 7)}`);
	const partial = `${made}.partial`;
	mkdirSync(into, { recursive: true, mode: 0o700 });
	for (const left of readdirSync(into)) if (left.endsWith(".partial")) rmSync(join(into, left), { recursive: true, force: true });
	for (const store of storesIn(data)) {
		const to = join(partial, store, "store.sqlite");
		mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
		const database = new DatabaseSync(join(data, store, "store.sqlite"), { readOnly: true });
		try {
			// One moment held for the whole copy: without it, it begins again at each write of a busy session.
			database.exec("BEGIN");
			database.prepare("SELECT count(*) FROM sqlite_master").get();
			await backup(database, to);
			chmodSync(to, 0o600);
		} finally {
			database.close();
		}
	}
	renameSync(partial, made);
	for (const old of readdirSync(into).sort().slice(0, -KEPT)) rmSync(join(into, old), { recursive: true, force: true });
	return made;
}

/**
 * Puts the stores of `copy` in place while the Pi is stopped; every store that stood there goes to `aside`, new sessions' too. Run again after a cut it
 * does the same: what lies aside already stays there, as what stands in its place now came from the copy.
 */
function putBack(copy, data, aside) {
	for (const store of storesIn(data))
		// The store last: without it the folder isn't a store any more, and a log of its writes left behind would be read into the copy.
		for (const file of ["store.sqlite-wal", "store.sqlite-shm", "store.sqlite"]) {
			if (!existsSync(join(data, store, file)) || existsSync(join(aside, store, file))) continue;
			mkdirSync(join(aside, store), { recursive: true, mode: 0o700 });
			renameSync(join(data, store, file), join(aside, store, file));
		}
	for (const store of storesIn(copy)) {
		mkdirSync(join(data, store), { recursive: true, mode: 0o700 });
		copyFileSync(join(copy, store, "store.sqlite"), join(data, store, "store.sqlite.new"));
		chmodSync(join(data, store, "store.sqlite.new"), 0o600);
		renameSync(join(data, store, "store.sqlite.new"), join(data, store, "store.sqlite"));
	}
}

try {
	paths = asked("paths");
	FOLDER = join(paths.state, "ultimate-update");
	JOURNAL = join(FOLDER, "journal.json");
	LOG = join(FOLDER, "log");
	COPIES = join(FOLDER, "copies");
	mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
	if (options.status) status();
	else if (process.env[AT_WORK]) {
		if (read()?.outcome === null) await work(read());
	} else await (command === "update" ? update() : back());
} catch (error) {
	console.error(`ultimate: ${error.message}`);
	process.exit(error instanceof Refusal ? 1 : 2);
}
