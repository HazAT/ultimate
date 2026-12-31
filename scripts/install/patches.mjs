// Ultimate's patches for Pi Roam, beside the original: a copy of the installed build with our finished files in it, which `current` of
// pi.dev's installer then names. The original is never written to, so going back is pointing at it again. Whatever isn't exactly as we
// know it leaves Pi Roam as it is, and Ultimate runs without the patches.
//
// pi.dev's folder: `pi-roam/<build>/` for each build, `current` a link to one, `node/` and `pi-env/` shared. Ours is one more build,
// `pi-roam/<build>-ultimate-<set>`; its installer replaces it with the next update and prunes it as any other.
import { spawn, spawnSync } from "node:child_process";
import {
	constants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statfsSync, statSync, symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { contents, digest, sha256 } from "./builds.mjs";

/** Why there are no patches, in words for the person. */
export class NoPatches extends Error {}

const COPY = /^(\d{12})-ultimate-[0-9a-f]{8}$/;
const BUILD = /^\d{12}$/;
const NEEDS_BYTES = 700_000_000;

const linkAt = (path) => {
	try {
		return readlinkSync(path);
	} catch {
		return undefined;
	}
};
/** Whether process `pid` is there, also where it is another user's. */
export const alive = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code === "EPERM";
	}
};

/** pi.dev's folder that the command `piRoam` starts from, and the build `current` names there. */
export function installOf(piRoam) {
	const target = linkAt(piRoam) ?? "";
	const [, root] = /^(\/.*)\/current\/bin\/pi-roam$/.exec(target) ?? [];
	if (root === undefined) {
		const isNpm = target.includes("node_modules/");
		throw new NoPatches(isNpm ? "Pi Roam from npm gets no patches yet, only the one from pi.dev" : "this Pi Roam wasn't installed by pi.dev's installer");
	}
	const install = { root, builds: join(root, "pi-roam") };
	current(install);
	return install;
}

/** The name of the build in use. */
export function current({ root }) {
	const [, name = ""] = /^pi-roam\/([^/]+)$/.exec(linkAt(join(root, "current")) ?? "") ?? [];
	if (!BUILD.test(name) && !COPY.test(name)) throw new NoPatches(`pi.dev's folder looks different from what this command knows (${root})`);
	return name;
}
export const isCopy = (name) => COPY.test(name);
export const originalOf = (name) => COPY.exec(name)?.[1] ?? name;

/** A process's command line from Linux's /proc, which slim systems without `ps` have too; undefined where it can't be read. */
const commandOf = (pid) => {
	try {
		return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ").trim();
	} catch {
		return undefined;
	}
};
/** Every running command line but this command's own, which may run on a copy's Node; undefined where they can't be read. */
function running() {
	if (existsSync("/proc/self/cmdline"))
		return readdirSync("/proc")
			.filter((pid) => /^\d+$/.test(pid) && Number(pid) !== process.pid)
			.map((pid) => `${pid} ${commandOf(pid) ?? ""}`);
	const { status, stdout } = spawnSync("ps", ["-ax", "-ww", "-o", "pid=,command="], { encoding: "utf8", maxBuffer: 64_000_000 });
	if (status !== 0) return undefined;
	return stdout.split("\n").filter((line) => Number.parseInt(line, 10) !== process.pid);
}
/** Which folder a path leads to, whatever links it goes through; undefined where that can't be seen. */
const folderAt = (path) => {
	try {
		const { dev, ino } = statSync(path, { bigint: true });
		return `${dev}:${ino}`;
	} catch {
		return undefined;
	}
};
/**
 * Whether a command line names this install's build `name`: another install on this machine may have one of the same name.
 * Undefined where it names one that can't be found.
 */
function names(line, { builds }, name) {
	const own = folderAt(join(builds, name));
	const found = [...line.matchAll(`/pi-roam/${name}/`)].map(({ index }) => {
		const before = line.slice(0, index);
		// Nothing says where in the line the path begins, as folders may have spaces in their names.
		const folders = [...before.matchAll("/")].map((slash) => folderAt(`${before.slice(slash.index)}/pi-roam/${name}`)).filter((folder) => folder !== undefined);
		return folders.length === 0 ? undefined : folders.includes(own);
	});
	return found.includes(true) || (found.includes(undefined) ? undefined : false);
}
/** The build that process runs from, if it is one of this install. */
export function buildOf(install, pid) {
	const stdout = existsSync("/proc/self/cmdline")
		? (commandOf(pid) ?? "")
		: (spawnSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout ?? "");
	const name = /\/pi-roam\/(\d{12}(?:-ultimate-[0-9a-f]{8})?)\/node_modules\//.exec(stdout)?.[1];
	return name !== undefined && names(stdout, install, name) ? name : undefined;
}

/**
 * Removes what is ours and nobody needs: copies neither in use, named by `current` nor in `kept` (the build an update left, for `ultimate back`),
 * and what a run that was cut off left. The names of the copies it removed, and of those still in use.
 */
export function clean(install, kept = []) {
	const { root, builds } = install;
	for (const name of readdirSync(root)) {
		const [, kind, pid] = /^(current\.new|\.staging)[.-](\d+)$/.exec(name) ?? [];
		if (pid === undefined || alive(Number(pid))) continue;
		if (kind !== ".staging") rmSync(join(root, name));
		else if (existsSync(join(root, name, "ultimate")) || linkAt(join(root, name, "home")) !== undefined) endTrial(join(root, name));
	}
	const now = current(install);
	const lines = running();
	const removed = [];
	const inUse = [];
	for (const name of readdirSync(builds)) {
		if (!COPY.test(name) || name === now || kept.includes(name)) continue;
		// In doubt it stays.
		if (lines === undefined || lines.some((line) => names(line, install, name) !== false)) {
			inUse.push(name);
			continue;
		}
		// The installer's note of the build before; it holds nothing once that is gone.
		if (linkAt(join(root, "previous")) === `pi-roam/${name}`) rmSync(join(root, "previous"));
		rmSync(join(builds, name), { recursive: true, force: true });
		removed.push(name);
	}
	return { removed, inUse };
}

/** Has `current` name another build: a new link renamed over it, so it always names one of the two. */
export function switchTo({ root, builds }, name) {
	if (!existsSync(join(builds, name, "bin/pi-roam"))) throw new Error(`${join(builds, name)} is missing`);
	const link = join(root, `current.new.${process.pid}`);
	rmSync(link, { force: true });
	symlinkSync(`pi-roam/${name}`, link);
	renameSync(link, join(root, "current"));
}

/** The copy that this Ultimate would have in use for the installed build: its name, and the set in `sets` it is made of. */
export function wanted(install, sets) {
	const build = originalOf(current(install));
	const folder = join(sets, build);
	if (!existsSync(join(folder, "set.json"))) return undefined;
	const text = readFileSync(join(folder, "set.json"));
	return { build, folder, set: JSON.parse(text), name: `${build}-ultimate-${sha256(text).slice(0, 8)}` };
}

/** An empty Pi that nobody uses, for the copy's first start. Its sockets need a short path, so it lies in the system's temporary folder, and `home` in the staging folder leads there. */
function trialIn(staging) {
	const home = linkAt(join(staging, "home"));
	if (home === undefined) return undefined;
	const { XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_STATE_HOME, XDG_CACHE_HOME, ...env } = process.env;
	return { home, command: join(staging, "ultimate/bin/pi-roam"), pi: ["--dir", join(home, "pi")], env: { ...env, HOME: home } };
}
function endTrial(staging) {
	const trial = trialIn(staging);
	if (trial !== undefined) {
		spawnSync(trial.command, ["stop", ...trial.pi], { env: trial.env, stdio: "ignore", timeout: 30_000 });
		rmSync(trial.home, { recursive: true, force: true });
	}
	rmSync(staging, { recursive: true, force: true });
}

/** Makes that copy, checks every file of it and starts it once; the original stays as it is. */
export async function make(install, { build, folder, set, name }) {
	const { root, builds } = install;
	const original = join(builds, build);
	const known = existsSync(original) ? contents(original) : new Map();
	if (known.size === 0) throw new NoPatches(`pi.dev's own build ${build} is missing beside our copy`);
	if (digest(known) !== set.before) {
		const [changed] = Object.entries(set.files).find(([path, { before }]) => (known.get(path) ?? null) !== before) ?? [];
		throw new NoPatches(`somebody changed the files of this Pi Roam${changed ? ` (${changed})` : ""}`);
	}
	const target = join(builds, name);
	if (existsSync(target)) {
		// Whole, as it was renamed into place: a run was cut off before the switch, or another Pi still runs from it.
		if (digest(contents(target)) === set.after) return;
		throw new NoPatches(`somebody changed the patched copy in ${target}`);
	}
	const { bavail, bsize } = statfsSync(root);
	if (bavail * bsize < NEEDS_BYTES) throw new NoPatches("the disk has less than 700 MB left");

	// The installer's own name for such a folder: it, too, removes one whose process is gone. As deep as a build, for the copy's links.
	const staging = join(root, `.staging-${process.pid}`);
	const copy = join(staging, "ultimate");
	const stopped = (signal) => {
		endTrial(staging);
		process.exit(signal === "SIGINT" ? 130 : 143);
	};
	const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
	for (const signal of signals) process.once(signal, stopped);
	try {
		mkdirSync(copy, { recursive: true });
		cpSync(original, copy, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
		for (const [path, { after }] of Object.entries(set.files)) {
			if (after === null) rmSync(join(copy, path));
			else {
				mkdirSync(dirname(join(copy, path)), { recursive: true });
				copyFileSync(join(folder, "files", path), join(copy, path));
			}
		}
		if (digest(contents(copy)) !== set.after) throw new NoPatches("the patched copy didn't come out as it should");
		await tried(staging);
		renameSync(copy, target);
	} finally {
		endTrial(staging);
		for (const signal of signals) process.off(signal, stopped);
	}
}

/** Starts the copy on an empty Pi and sees that all of its plugins load. */
async function tried(staging) {
	symlinkSync(mkdtempSync(join(tmpdir(), "ultimate-")), join(staging, "home"));
	const { command, pi, env } = trialIn(staging);
	const run = (...args) =>
		new Promise((resolve, reject) => {
			const child = spawn(command, [...args, ...pi], { env, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 });
			let text = "";
			let why = "";
			child.stderr.setEncoding("utf8").on("data", (part) => {
				why += part;
			});
			child.stdout.setEncoding("utf8").on("data", (part) => {
				text += part;
			});
			child.once("error", reject).once("close", (code) => (code === 0 ? resolve(text) : reject(new NoPatches(`the patched copy doesn't start on this machine (${why.trim().split("\n").at(-1).slice(0, 300)})`))));
		});
	await run("start", "--port", "0");
	const { plugins } = JSON.parse((await run("plugin", "list", "--json")).trim().split("\n").at(-1));
	const failing = plugins.filter(({ switch: now, state }) => now.on && state !== "loaded").map(({ name }) => name);
	// Here, not only in the end: once the copy has moved, its command can't stop what it started.
	await run("stop");
	if (failing.length > 0) throw new NoPatches(`in the patched copy these don't load: ${failing.join(", ")}`);
}
