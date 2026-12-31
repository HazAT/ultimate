// The labs on this machine: each is a folder in /tmp and a systemd user service of the same name.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { roamSource, useClient } from "../named-pi.mjs";

export const WORKTREE = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const PREFIX = "ultimate-lab-";
const PARTS = import.meta.dirname;
const binOf = ({ source }) => join(source, "apps/roam/src/bin.ts");

/** Without the sign-in and invite links in it, which a failed navigation names in full. */
const redacted = (text) => text.replace(/https?:\/\/\S*\/_pi-roam\/\S+/g, "<sign-in link hidden>");
export const log = (line) => console.error(`lab: ${redacted(line)}`);
const unitOf = (id) => `${PREFIX}${id}.service`;
/** No lab lives longer, whatever `lab.json` says. */
export const LONGEST_HOURS = 48;
export const endOf = ({ startedAt, hours }) => new Date(Date.parse(startedAt) + hours * 3_600_000).toISOString();
const dirOf = (id) => join("/tmp", PREFIX + id);
/** `undefined` without the file: a lab that is being removed can lose it at any moment. */
const read = (file) => {
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
		throw error;
	}
};

/** Not while it is "deactivating": `cleanup.sh` is removing the lab then. */
const running = (id) =>
	["active", "activating"].includes(
		spawnSync("systemctl", ["--user", "is-active", unitOf(id)], { encoding: "utf8" }).stdout.trim(),
	);

/** Every lab here, also one whose service is gone and left its folder. */
export function labs() {
	return readdirSync("/tmp")
		.filter((name) => name.startsWith(PREFIX))
		.map((name) => {
			const id = name.slice(PREFIX.length);
			const dir = dirOf(id);
			const state = read(join(dir, "lab.json"));
			const server = read(join(dir, "running.json"));
			return { id, dir, ...state, port: server?.port, serverPid: server?.pid, model: server?.model, running: running(id) };
		});
}

/** The lab `id`, else this worktree's newest. */
export function labNamed(id = process.env.LAB) {
	const all = labs();
	const found =
		id === undefined
			? all.filter((lab) => lab.running && lab.worktree === WORKTREE).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]
			: all.find((lab) => lab.id === id);
	if (found === undefined) throw new Error(id === undefined ? "no lab runs for this worktree: `lab up`" : `no lab ${id}`);
	if (found.people === undefined) throw new Error(`lab ${found.id} is still starting: try again once its \`lab up\` has ended. If that was cut off: \`lab down ${found.id}\`, then \`lab up\``);
	return found;
}

export function remember(lab, facts) {
	const file = join(lab.dir, "lab.json");
	// In one step: the lab's own process reads it at any time.
	writeFileSync(`${file}.new`, JSON.stringify({ ...read(file), ...facts }, null, "\t"), { mode: 0o600 });
	renameSync(`${file}.new`, file);
	return Object.assign(lab, facts);
}

/** Runs what `owner.mjs` and the scripts on it read against `lab`'s Pi, with that Pi's own client; call it before importing them. */
export function useLab(lab) {
	const env = labEnv(lab);
	// The browser's profile goes into the lab's folder too, and away with it.
	Object.assign(process.env, env, { TMPDIR: join(lab.dir, "tmp") });
	useClient();
}
export const labEnv = (lab) => ({
	LAB: lab.id,
	ROAM_ORIGIN: `http://127.0.0.1:${lab.port}`,
	ROAM_DIR: join(lab.dir, "pi"),
	ROAM_CACHE: join(lab.dir, "people"),
	ROAM_SOURCE: lab.source,
});

/** The plugins a lab installs. */
export const PLUGINS = join(WORKTREE, "plugins");

/** The environment of the lab's Pi: nothing of the caller's, so no key, agent socket or XDG folder of a person gets in. */
const piEnv = ({ dir, source }) => ({
	HOME: join(dir, "home"),
	TMPDIR: join(dir, "tmp"),
	// First a stand-in for the `claude` command, which needs no login: never the one of whoever runs the lab.
	PATH: `${join(dir, "bin")}:${process.env.PATH}`,
	LANG: "C.UTF-8",
	USER: process.env.USER,
	SHELL: "/bin/bash",
	// A checkout would give an SSH machine the daemon cargo built here, which needs this machine's glibc; these are static.
	PI_ROAM_PI_ENV_DAEMONS: join(source, "packages/env/bin"),
});

/**
 * A new lab's folder; `fresh`: its Pi gets no model; `real` (`lab up --real`): `codexAuth`, the Codex CLI's sign-in its
 * OpenAI models read, and `radiusKey`, the file with the Radius API key its Radius models and functions read.
 */
export function makeLab(hours, fresh = false, real = undefined) {
	const source = roamSource();
	// A lab only reads its source: one that isn't installed and built is refused, never installed here.
	if (!existsSync(join(source, "node_modules"))) throw new Error(`${source} has no node_modules: install and build Pi Roam there first, or name another with ROAM_SOURCE`);
	const dir = mkdtempSync(join("/tmp", PREFIX));
	const id = dir.slice(join("/tmp", PREFIX).length);
	for (const folder of ["home", "tmp", "pi", "people", "work", "shots", "bin"]) mkdirSync(join(dir, folder), { mode: 0o700 });
	for (const script of ["cleanup.sh", "remote-cleanup.sh"]) copyFileSync(join(PARTS, script), join(dir, script));
	chmodSync(join(dir, "cleanup.sh"), 0o700);
	writeFileSync(join(dir, "bin/claude"), `#!/bin/sh\nexec "${process.execPath}" "${join(PLUGINS, "claude-code/test/fake-claude.mjs")}" "$@"\n`, { mode: 0o700 });
	return remember({ id, dir }, { worktree: WORKTREE, source, startedAt: new Date().toISOString(), hours, fresh, real });
}

/** Starts a lab's service: the scripted model and the Pi's server. Its end, however it comes, runs `cleanup.sh`. */
export async function startLab(lab) {
	const { id, dir } = lab;
	const env = Object.entries(piEnv(lab)).map(([name, value]) => `${name}=${value}`);
	execFileSync("systemd-run", [
		"--user",
		"--quiet",
		"--collect",
		`--unit=${unitOf(id)}`,
		`--property=RuntimeMaxSec=${LONGEST_HOURS * 3600}`,
		"--property=TimeoutStopSec=60",
		`--property=ExecStopPost=${join(dir, "cleanup.sh")} ${dir}`,
		`--working-directory=${join(dir, "home")}`,
		"/usr/bin/env",
		"-i",
		...env,
		process.execPath,
		"--disable-warning=ExperimentalWarning",
		join(PARTS, "keeper.mjs"),
		dir,
		binOf(lab),
	]);
	await eventually("the Pi's server to listen", () => {
		if (!running(id)) throw new Error("the lab ended while it started; `journalctl --user -u " + unitOf(id) + "`");
		return read(join(dir, "running.json"))?.pid;
	});
	return Object.assign(lab, labs().find((each) => each.id === id));
}

/** Ends a lab and waits until its folder, service and container are gone. */
export function stopLab(lab) {
	spawnSync("systemctl", ["--user", "stop", unitOf(lab.id)]);
	// A lab whose service never cleaned up, as after a kill of systemd itself.
	if (existsSync(lab.dir)) execFileSync("sh", [join(PARTS, "cleanup.sh"), lab.dir], { stdio: "inherit" });
	if (existsSync(lab.dir)) throw new Error(`${lab.dir} is still there`);
}

/** Removes containers whose lab is gone, as after a power cut: their folder was in /tmp. */
export function sweep() {
	const names = spawnSync("podman", ["ps", "--all", "--filter", `name=^${PREFIX}`, "--format", "{{.Names}}"], { encoding: "utf8" }).stdout ?? "";
	for (const name of names.split("\n").filter(Boolean))
		if (!existsSync(join("/tmp", name))) spawnSync("podman", ["rm", "--force", "--time", "0", name]);
}

/** Pi Roam's command line for the lab's Pi; its output, sign-in links hidden. */
export function roam(lab, ...args) {
	const ran = spawnSync(
		process.execPath,
		["--conditions=source", "--disable-warning=ExperimentalWarning", binOf(lab), ...args, "--dir", join(lab.dir, "pi")],
		{ env: piEnv(lab), cwd: lab.dir, encoding: "utf8" },
	);
	const said = redacted(`${ran.stdout}${ran.stderr}`).trim();
	if (ran.status !== 0) throw new Error(`pi-roam ${args.join(" ")} failed:\n${said}`);
	return said;
}

/**
 * The plugins that are on in the lab's Pi and don't run, on the server, in the page or in a session, with their state; none:
 * `undefined`. An apply prints such a failure and succeeds, and `pi-roam status` leaves out a session's.
 */
export function failingPlugins(lab) {
	if (!labNamed(lab.id).serverPid) return "all of them: the server is down";
	const listed = roam(lab, "plugin", "list", "--json").split("\n").find((line) => line.startsWith("{"));
	const failing = JSON.parse(listed).plugins.filter((plugin) => plugin.switch.on && plugin.state !== "loaded");
	return failing.length === 0 ? undefined : failing.map(({ name, state }) => `${name} (${state === "changed" ? "edited since: `lab apply`" : state})`).join(", ");
}

/** Waits until `check` answers something, asking every 50 ms. */
export async function eventually(what, check, timeout = 60_000) {
	for (const end = Date.now() + timeout; ; ) {
		const value = await check();
		if (value) return value;
		if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}
