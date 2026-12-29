// What `ultimate` does once it is on the machine: has Pi Roam run our plugins, sees that they do, and prints the link. Every step
// looks first at what is there, so it can be cut off and run again at any time. Plain JavaScript for any Node there is: it runs
// with Pi Roam's own where that has one, else with the one on the PATH. No packages.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildOf, clean, current, installOf, isCopy, make, NoPatches, originalOf, switchTo, wanted } from "./patches.mjs";

const OURS = dirname(fileURLToPath(import.meta.url));
const PLUGINS = join(OURS, "plugins");
/** Where this command put Claude Code's plugin and reader mode while they were not among ours. */
const FORMER = join(dirname(OURS), "pi-roam-plugins");
/** What `undo` leaves on the Pi where sessions may use Claude Code's models. */
const CLAUDE_ALONE = join(PLUGINS, "claude-code");
const CLAUDE = "ultimate.claude-code";
/** Noted by the command `ultimate` where it installed Pi Roam itself: `undo --all` takes that off too. */
const INSTALLED = join(dirname(OURS), "pi-roam-installed");
const PATCHES = join(OURS, "patches");
/** The oldest Pi Roam this command installs on; a later one of the same major version fits too. Not above what pi.dev's installer brings. */
const NEEDS = [1, 11];
const INSTALL = "curl -fsSL https://pi.dev/roam/install.sh | sh";
/** The command `ultimate` on the PATH, where pi.dev's installer puts `pi-roam`. */
const LINK = join(homedir(), ".local/bin/ultimate");
const HOME_PORT = 8799;

const say = (line) => console.log(line);
class Failure extends Error {}

const [command, target, flag] = parsed(process.argv.slice(2));

const onPi = target.map((each) => ` ${each}`).join("");
/** The Pi's own part of a name: none for the default Pi. */
const named = target[1] === undefined ? "" : `-${target[1]}`;
/** Whether Pi Roam is to start with this computer, as the command `ultimate` asked: "yes" or "no", noted per Pi. */
const AT_BOOT = join(dirname(OURS), `at-boot${named}`);
/**
 * What the Pi had before Ultimate came, noted at its install: the sources taken off for ours, which `undo` brings back. That it is
 * there says that this Pi runs Ultimate from this folder.
 */
const BEFORE = join(dirname(OURS), `before${named}.json`);
/** What the command `ultimate` puts in its folder, of every Pi; anything else there is somebody's own. */
const KEPT = /^(ultimate|ultimate\.new|pi-roam-plugins\.old|restart\.log|before(-.+)?\.json|at-boot(-[^.]+)?(\.linger)?)$/;
/** What says that a Pi runs Ultimate from this folder: ours from this release on, `at-boot` of an install before it. */
const USED = /^(before(-.+)?\.json|at-boot(-[^.]+)?)$/;
const tilde = (path) => (path.startsWith(`${homedir()}/`) ? `~${path.slice(homedir().length)}` : path);

function parsed(args) {
	const command = ["undo", "status", "repair"].includes(args[0]) ? args.shift() : "install";
	const options = { install: ["--without-patches"], undo: ["--patches", "--all"], status: [], repair: [] }[command];
	const flags = args.filter((arg) => options.includes(arg));
	const [pi, name, ...rest] = args.filter((arg) => !options.includes(arg));
	if (flags.length > 1 || (pi !== undefined && (pi !== "--pi" || !name || rest.length > 0))) {
		console.error(
			"usage: ultimate [--without-patches] [--yes] [--pi <name>]\n       ultimate status [--pi <name>]\n       ultimate repair [--pi <name>]\n       ultimate undo [--patches | --all] [--pi <name>]\n       ultimate update | back … (`ultimate update --help`)\nThe Ultimate app of version 1 starts with: npx ultimate@1",
		);
		process.exit(2);
	}
	return [command, pi === undefined ? [] : ["--pi", name], flags[0]];
}

/** What Pi Roam said of a failure, without a sign-in link. */
const unsigned = (text) => text.replace(/\S*\/_pi-roam\/\S*/g, "(a sign-in link)").trim();
/** Runs Pi Roam's command line on the Pi; its output, or a failure in its words. The sign-in link in it is never shown here. */
function roam(...args) {
	const { status, stdout, stderr, error } = spawnSync(process.env.PI_ROAM, [...args, ...target], { encoding: "utf8" });
	if (error) throw new Failure(`Pi Roam could not be run: ${error.message}`);
	if (status !== 0) throw new Failure(`\`pi-roam ${args.join(" ")}\` failed:\n${unsigned(`${stderr}${stdout}`)}`);
	return stdout;
}
/** In a session of its own: run from an agent's shell, this command ends with the server, and the start has to go on. */
async function restart() {
	const log = join(dirname(OURS), "restart.log");
	const out = openSync(log, "w+", 0o600);
	// It will hold a sign-in link: without a name nothing of it stays, however this ends.
	rmSync(log);
	try {
		const child = spawn(process.env.PI_ROAM, ["restart", ...target], { detached: true, stdio: ["ignore", out, out] });
		const code = await new Promise((resolve, reject) => child.once("error", reject).once("exit", resolve));
		if (code === 0) return;
		const said = Buffer.alloc(64_000);
		const text = said.toString("utf8", 0, readSync(out, said, 0, said.length, 0));
		throw new Failure(`Pi Roam could not be restarted. \`pi-roam status${onPi}\` says whether it runs.\n${unsigned(text)}`);
	} finally {
		closeSync(out);
	}
}
/** The last line of its output, as JSON. */
const asked = (...args) => JSON.parse(roam(...args, "--json").trim().split("\n").at(-1));

const plugins = () => asked("plugin", "list").plugins;
const sources = () => asked("plugin", "sources").sources;
const isFrom = (folder) => ({ source }) => source === `dir:${folder}`;

/** Asks our setup in the running Pi something, over the socket Pi Roam's own command line uses. */
function setup(args, name = "ultimate-setup") {
	const { data } = asked("paths");
	// From inside the folder: a socket's path may be too long as a whole.
	const from = process.cwd();
	process.chdir(data);
	const answer = new Promise((resolve, reject) => {
		const socket = createConnection("server.sock");
		let text = "";
		socket.setEncoding("utf8");
		socket.setTimeout(60_000, () => socket.destroy(new Error("it didn't answer")));
		socket.on("connect", () => socket.write(`${JSON.stringify({ kind: "command", name, args })}\n`));
		socket.on("data", (part) => {
			text += part;
			if (!text.includes("\n")) return;
			socket.end();
			resolve(JSON.parse(text.slice(0, text.indexOf("\n"))));
		});
		socket.on("error", reject);
		socket.on("close", () => reject(new Error("it ended without an answer")));
	});
	return answer.finally(() => process.chdir(from));
}

/** The names of the plugins in our folder. */
const carried = () =>
	JSON.parse(readFileSync(join(PLUGINS, "package.json"), "utf8")).chord.plugins.map((name) => JSON.parse(readFileSync(join(PLUGINS, name, "plugin.json"), "utf8")).name);

/**
 * Takes off the other sources in `there` that bring some of our plugins alone, as Claude Code's own: of two with one name Pi Roam
 * runs neither. Answers them. Refuses a source that also has others, and all of Ultimate from elsewhere.
 */
function makeRoom(there) {
	const ours = carried();
	const doubled = there.filter((row) => !isFrom(PLUGINS)(row) && (isFrom(FORMER)(row) || row.plugins.some((name) => ours.includes(name))));
	if (doubled.some((row) => row.plugins.includes("ultimate.agent")))
		throw new Failure("this Pi runs Ultimate's plugins from another folder already (`pi-roam plugin sources`). Nothing was changed.");
	const stuck = doubled.find((row) => !row.plugins.every((name) => ours.includes(name)));
	if (stuck)
		throw new Failure(`this Pi has some of Ultimate's plugins from another place, together with others: ${stuck.label}. Nothing was changed. Take it off, then run this again:
  pi-roam plugin remove '${stuck.label}'${onPi}`);
	// Before anything is taken off, so that an install cut off still knows. What lies in this command's folder was its own.
	const taken = doubled.filter(({ source }) => !source.startsWith(`dir:${dirname(OURS)}/`)).map(({ label }) => label);
	note([...new Set([...noted(), ...taken])]);
	for (const { label, source } of doubled) {
		say(`Ultimate brings the plugins of ${label} itself now, so that is taken off. Their settings and data stay.`);
		try {
			roam("plugin", "remove", label);
		} catch (error) {
			// Pi Roam's command also fails where the source is off and something else of the Pi doesn't run.
			if (sources().some((row) => row.source === source)) throw error;
		}
	}
	return doubled;
}

/** The sources noted in `BEFORE`. */
const noted = () => (existsSync(BEFORE) ? JSON.parse(readFileSync(BEFORE, "utf8")).sources : []);
const note = (sources) => writeFileSync(BEFORE, `${JSON.stringify({ sources }, null, "\t")}\n`);

/**
 * Takes off this command's folder where no Pi runs Ultimate from it any more: all of it but what somebody else put there. Not
 * where this command installed Pi Roam: `undo --all` takes that off, and the folder with it.
 */
function leave() {
	const folder = dirname(OURS);
	if (existsSync(INSTALLED)) return;
	const there = readdirSync(folder);
	if (there.some((name) => USED.test(name))) return;
	for (const name of there.filter((name) => KEPT.test(name))) rmSync(join(folder, name), { recursive: true, force: true });
	const rest = readdirSync(folder);
	if (rest.length === 0) rmSync(folder, { recursive: true });
	else say(`${tilde(folder)} keeps only what wasn't Ultimate's: ${rest.join(", ")}.`);
}

/** Takes back the fetch of a first install that left nothing on the Pi. */
function unfetchFirst() {
	if (process.env.ULTIMATE_FRESH === "1" && !existsSync(BEFORE)) leave();
}

/** The build of this install the running Pi was started from; undefined when it doesn't run, or from elsewhere. */
function runs(install, ...pi) {
	const { status, stdout } = spawnSync(process.env.PI_ROAM, ["status", ...pi], { encoding: "utf8" });
	return status === 0 ? buildOf(install, /^\s*pid\s+(\d+)$/m.exec(stdout)?.[1]) : undefined;
}
/** The other named Pis that run from one of these builds; none where Pi Roam can't list them. */
function others(install, ...builds) {
	const { status, stdout } = spawnSync(process.env.PI_ROAM, ["list", "--json"], { encoding: "utf8" });
	if (status !== 0) return [];
	const { pis } = JSON.parse(stdout);
	const own = target[1] ?? "default";
	return pis.map(({ name }) => name).filter((name) => name !== own && builds.includes(runs(install, "--pi", name)));
}

/** The build `ultimate update` left, which `ultimate back` goes to: kept until the next update (update.mjs). */
function left() {
	try {
		const { from } = JSON.parse(readFileSync(join(asked("paths").state, "ultimate-update/journal.json"), "utf8"));
		return typeof from?.build === "string" ? [from.build] : [];
	} catch {
		return [];
	}
}

function isPatched() {
	try {
		return isCopy(current(installOf(process.env.PI_ROAM)));
	} catch {
		return false;
	}
}

/** The patches: a changed copy of Pi Roam beside it, in use from here on. Without them Ultimate runs too, so nothing here stops the install. */
async function patch() {
	let install;
	try {
		install = installOf(process.env.PI_ROAM);
		const before = current(install);
		const copy = wanted(install, PATCHES);
		if (copy === undefined) {
			if (!isCopy(before)) throw new NoPatches(`there are none for this Pi Roam yet (build ${before}). Run this command again later`);
			return say("The patches of Pi Roam stay as they are.");
		}
		const from = runs(install, ...target);
		if (from === undefined) throw new NoPatches("this Pi runs from another Pi Roam than the command `pi-roam` starts");
		if (before !== copy.name) {
			say("Making a patched copy of Pi Roam beside it…");
			await make(install, copy);
			if (current(install) !== before) throw new NoPatches("Pi Roam was updated meanwhile. Run this command again");
			switchTo(install, copy.name);
		}
		if (from !== copy.name) {
			say("Restarting Pi Roam from the patched copy. Agents at work go on afterwards.");
			try {
				await restart();
			} catch {
				switchTo(install, isCopy(before) && before !== copy.name ? before : copy.build);
				if (runs(install, ...target) !== current(install)) await restart();
				throw new NoPatches("Pi Roam didn't start with them. It runs as before");
			}
			say(`Pi Roam runs with Ultimate's patches. Every other Pi on this machine that \`pi-roam\` starts gets them too, at its next restart; --without-patches leaves them out.`);
		} else say("Pi Roam runs with Ultimate's patches.");
	} catch (error) {
		if (error instanceof Failure) throw error;
		say(`Ultimate runs without its patches of Pi Roam: ${error.message}.`);
	} finally {
		try {
			if (install !== undefined) clean(install, left());
		} catch {
			// What is left over is tried again with the next run.
		}
	}
}

/** Pi Roam as pi.dev brought it, for every Pi of this install; whether there was anything to take back. */
async function takeBack() {
	let install;
	try {
		install = installOf(process.env.PI_ROAM);
	} catch (error) {
		if (error instanceof NoPatches) return false;
		throw error;
	}
	const before = current(install);
	const from = runs(install, ...target);
	if (isCopy(before)) {
		try {
			switchTo(install, originalOf(before));
		} catch (error) {
			throw new Failure(`Pi Roam can't go back to its original: ${error.message}. This brings it anew:\n  ${INSTALL}`);
		}
	}
	if (from !== undefined && isCopy(from)) {
		say("Restarting Pi Roam without the patches. Agents at work go on afterwards.");
		await restart();
	}
	const { removed, inUse } = clean(install);
	if (!isCopy(before) && removed.length === 0 && inUse.length === 0) return false;
	say("Pi Roam is as pi.dev brought it, without the patches.");
	if (inUse.length > 0) {
		const names = others(install, ...inUse);
		say(`${names.length > 0 ? `These Pis still run with the patches, until you restart them: ${names.join(", ")}` : "Something still seems to run from the patched copy"}. Then \`${join(OURS, "ultimate")} undo --patches\` removes the copy.`);
	}
	return true;
}

/**
 * Takes back the fetch of a version that has the plugins of `FORMER` too, while the Pi may still run them from there: its next start
 * would run neither. Only before anything of the new version was loaded.
 */
function unfetch() {
	if (!existsSync(FORMER)) return;
	const git = (...args) => spawnSync("git", ["-C", OURS, ...args], { encoding: "utf8" });
	const { status, stdout } = git("show", "ORIG_HEAD:plugins/package.json");
	if (status === 0 && !stdout.includes('"claude-code"')) git("reset", "--quiet", "--hard", "ORIG_HEAD");
}

/** `FORMER` is no source any more. */
function retire() {
	if (!existsSync(FORMER)) return;
	rmSync(`${FORMER}.old`, { recursive: true, force: true });
	renameSync(FORMER, `${FORMER}.old`);
	say(`Nothing uses ${FORMER}.old any more; you can delete it.`);
}

/** A port nothing listens on now. */
function freePort() {
	return new Promise((resolve, reject) => {
		const server = createServer().once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		});
	});
}

/**
 * Starts the Pi unless it runs. Where its port is taken and nothing chose it, as 8799 of the default Pi by another program,
 * on a free one kept in the Pi's pi.json: answers that, else undefined.
 */
async function start() {
	try {
		roam("start");
		return undefined;
	} catch (error) {
		if (!(error instanceof Failure) || !/port is in use/.test(error.message)) throw error;
		const file = join(asked("paths").config, "pi.json");
		let config = {};
		try {
			if (existsSync(file)) config = JSON.parse(readFileSync(file, "utf8"));
		} catch {
			throw error;
		}
		if (config.port !== undefined) throw error;
		const port = await freePort();
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, `${JSON.stringify({ ...config, port }, null, "\t")}\n`, { mode: 0o600 });
		roam("start");
		return { port, file };
	}
}

/** The sources that were taken off for ours, whether ours are on the Pi already, and the port it moved to. */
async function prepare() {
	const version = roam("--version").trim();
	const [major, minor] = version.split(".").map(Number);
	if (major !== NEEDS[0] || minor < NEEDS[1])
		throw new Failure(`Pi Roam ${version} doesn't fit: Ultimate needs ${NEEDS.join(".")} or a later ${NEEDS[0]}.x. Update it, then run this again:\n  ${INSTALL}`);
	const moved = await start();
	say(`Pi Roam ${version} runs${moved ? ` on port ${moved.port}, as something else listens on ${HOME_PORT}` : ""}.`);

	const there = sources();
	const isUpdate = there.some(isFrom(PLUGINS));
	const names = carried();
	if (!isUpdate && plugins().some(({ name }) => names.includes(name) && !there.some((row) => row.plugins.includes(name))))
		throw new Failure("this Pi has some of Ultimate's plugins in its own plugin folder (`pi-roam plugin list`). Nothing was changed.");
	return { isUpdate, former: makeRoom(there), moved };
}

async function install() {
	let ready;
	try {
		ready = await prepare();
	} catch (error) {
		unfetch();
		unfetchFirst();
		throw error;
	}
	const { isUpdate, former, moved } = ready;
	if (isUpdate) {
		retire();
		say("Loading the newest plugins…");
		roam("apply");
	} else {
		say("Installing the plugins…");
		try {
			roam("plugin", "install", PLUGINS, "--yes");
		} catch (error) {
			if (!sources().some(isFrom(PLUGINS))) {
				for (const { label } of former) roam("plugin", "install", label, "--yes");
				rmSync(BEFORE, { force: true });
				unfetchFirst();
			}
			throw error;
		}
		retire();
	}
	// After the plugins: whatever becomes of the patches, Ultimate is there. A restart for them brings new packages along.
	if (flag === undefined) await patch();
	else if (isPatched()) say("This Pi Roam has the patches already, for every Pi that `pi-roam` starts. `undo --patches` takes them off.");

	const own = () => plugins().filter(({ name, switch: now }) => name.startsWith("ultimate.") && now.on);
	// Pi Roam says so of every plugin whose package.json changed, until it starts anew: their packages came along.
	if (own().some(({ state }) => state === "needs_install")) {
		say("Restarting Pi Roam for the new plugins. Agents at work go on afterwards.");
		await restart();
	}
	const failing = own().filter(({ state }) => state !== "loaded");
	if (failing.length > 0)
		throw new Failure(`these plugins don't run: ${failing.map(({ name, state }) => `${name} (${state})`).join(", ")}. The Plugins page says why.`);
	const answer = await setup({ undo: false });
	if (answer.kind !== "answer") throw new Failure(`the setup did not answer (${answer.error ?? answer.kind}).`);
	const made = [linkCommand(), boot()].filter(Boolean);
	const link = /https?:\/\/\S+/.exec(roam("start"))?.[0];
	say(`\n${summary().join("\n")}`);
	if (made.length > 0) say(`\n${made.join("\n")}`);
	say(`\n${providers().join("\n")}`);
	const ultimate = onPath(dirname(LINK)) && linkOf(LINK) === join(OURS, "ultimate") ? "ultimate" : join(OURS, "ultimate");
	say(`\n\`${ultimate} status${onPi}\` says how both stand. \`${ultimate} update${onPi}\` brings the newest. \`${ultimate} undo${onPi}\` takes Ultimate off this Pi, and its patches${existsSync(INSTALLED) ? "; `undo --all` Pi Roam too" : ""}.`);
	say(`\nOpen this link, it signs you in once within 10 minutes:\n  ${link}`);
	say(`- A new link, any time: pi-roam login --link${onPi}`);
	say(`- On your phone or another computer: pi-roam login --radius${onPi} (needs a Radius account; it shows a QR code)`);
	say(`- After a restart of this computer: ${startsAtBoot() ? "the service starts Pi Roam" : `run pi-roam${onPi}`}`);
	if (moved) say(`- Port ${HOME_PORT} was taken, so Pi Roam listens on ${moved.port}, kept in ${tilde(moved.file)}`);
	if (!onPath(dirname(LINK))) say(`- ${tilde(dirname(LINK))} isn't on this shell's PATH yet: open a new terminal, or run: export PATH="$HOME/.local/bin:$PATH"`);
}

/** Whether `folder` is on the PATH this command was started with. */
const onPath = (folder) => (process.env.PATH ?? "").split(":").includes(folder);

/** Where `path` leads, if it is a link. */
function linkOf(path) {
	try {
		return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : undefined;
	} catch {
		return undefined;
	}
}

/** The command `ultimate` beside `pi-roam`, so that `ultimate status`, `update` and `undo` work as they are; what it made, or nothing. */
function linkCommand() {
	const ours = join(OURS, "ultimate");
	if (linkOf(LINK) === ours) return undefined;
	if (existsSync(LINK) || linkOf(LINK) !== undefined) return `${tilde(LINK)} is another command already, so it stays; this one is ${ours}.`;
	mkdirSync(dirname(LINK), { recursive: true });
	symlinkSync(ours, LINK);
	return `Made the command ${tilde(LINK)}, which leads to ${tilde(ours)}.`;
}

/** Takes off the command `ultimate` where it is this one. */
function unlinkCommand() {
	if (linkOf(LINK) === join(OURS, "ultimate")) rmSync(LINK);
}

/** The service that starts the Pi with this computer: systemd's for this user on Linux, launchd's on macOS. */
function service() {
	if (process.platform === "darwin") {
		const label = `dev.ultimate.pi-roam${named.replace("-", ".")}`;
		return { kind: "launchd", label, file: join(homedir(), "Library/LaunchAgents", `${label}.plist`) };
	}
	const name = `pi-roam${named}`;
	const config = process.env.XDG_CONFIG_HOME?.startsWith("/") ? process.env.XDG_CONFIG_HOME : join(homedir(), ".config");
	return { kind: "systemd", name, file: join(config, "systemd/user", `${name}.service`) };
}
const MARK = "Made by Ultimate's command";
const isOurs = (file) => existsSync(file) && readFileSync(file, "utf8").includes(MARK);
const startsAtBoot = () => isOurs(service().file);
const systemctl = (...args) => spawnSync("systemctl", ["--user", ...args], { encoding: "utf8" });

/** What the person answered to starting with this computer, done; what it made, or why not. Asked only by the command `ultimate`. */
function boot() {
	const wanted = process.env.ULTIMATE_AT_BOOT;
	if (wanted !== "yes" && wanted !== "no") return undefined;
	if (wanted === "no") {
		writeFileSync(AT_BOOT, "no\n");
		return `Pi Roam won't start with this computer: after a restart, run pi-roam${onPi}.`;
	}
	const at = service();
	if (existsSync(at.file) && !isOurs(at.file)) {
		writeFileSync(AT_BOOT, "no\n");
		return `${tilde(at.file)} is there already and not Ultimate's, so it stays as it is.`;
	}
	const pi = process.env.PI_ROAM;
	const path = [...new Set([dirname(pi), ...(process.env.PATH ?? "").split(":").filter(Boolean)])].join(":");
	if (at.kind === "launchd") {
		const xml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
		const strings = [pi, "start", ...target].map((each) => `\t\t<string>${xml(each)}</string>`).join("\n");
		mkdirSync(dirname(at.file), { recursive: true });
		writeFileSync(
			at.file,
			`<?xml version="1.0" encoding="UTF-8"?>
<!-- ${MARK} (\`ultimate undo\` takes it off): starts Pi Roam when you log in. -->
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>Label</key>
\t<string>${at.label}</string>
\t<key>ProgramArguments</key>
\t<array>
${strings}
\t</array>
\t<key>EnvironmentVariables</key>
\t<dict>
\t\t<key>PATH</key>
\t\t<string>${xml(path)}</string>
\t</dict>
\t<key>RunAtLoad</key>
\t<true/>
\t<key>StandardOutPath</key>
\t<string>/dev/null</string>
</dict>
</plist>
`,
		);
		writeFileSync(AT_BOOT, "yes\n");
		return `Made ${tilde(at.file)}, which starts Pi Roam when you log in to this Mac.`;
	}
	if (systemctl("show-environment").status !== 0) {
		writeFileSync(AT_BOOT, "no\n");
		return `This machine has no service manager of yours (systemd --user), so Pi Roam can't start with it: after a restart, run pi-roam${onPi}.`;
	}
	// systemd takes % as its own sign, and the quotes keep spaces.
	const quoted = (text) => `"${text.replace(/%/g, "%%").replace(/(["\\])/g, "\\$1")}"`;
	mkdirSync(dirname(at.file), { recursive: true });
	writeFileSync(
		at.file,
		`# ${MARK} (\`ultimate undo\` takes it off): starts Pi Roam with this computer.
[Unit]
Description=Pi Roam${named ? ` (${target[1]})` : ""}
After=network-online.target
Wants=network-online.target

[Service]
# \`pi-roam start\` leaves its supervisor and server running and returns; the supervisor starts the server again where it ends.
# Not "forking": \`pi-roam restart\` hands over to a new supervisor, and systemd would stop the Pi when the old one ends.
Type=oneshot
RemainAfterExit=yes
Environment=${quoted(`PATH=${path}`)}
ExecStart=${[pi, "start", ...target].map(quoted).join(" ")}
ExecStop=${[pi, "stop", ...target].map(quoted).join(" ")}
# What \`pi-roam start\` prints holds a sign-in link: nothing of it is kept.
StandardOutput=null
TimeoutStartSec=120

[Install]
WantedBy=default.target
`,
	);
	systemctl("daemon-reload");
	const enabled = systemctl("enable", `${at.name}.service`);
	if (enabled.status !== 0) {
		rmSync(at.file);
		systemctl("daemon-reload");
		writeFileSync(AT_BOOT, "no\n");
		return `systemd didn't take the service (${enabled.stderr.trim()}), so Pi Roam won't start with this computer: after a restart, run pi-roam${onPi}.`;
	}
	// Without lingering, systemd starts a user's services only once the user logs in.
	const user = userInfo().username;
	const lingers = () => spawnSync("loginctl", ["show-user", user, "--property=Linger"], { encoding: "utf8" }).stdout?.trim() === "Linger=yes";
	let when = "when this computer starts";
	if (!lingers()) {
		spawnSync("loginctl", ["enable-linger", "--no-ask-password", user], { stdio: "ignore" });
		if (lingers()) writeFileSync(`${AT_BOOT}.linger`, "");
		else when = `when you log in. To start it before anybody logs in: sudo loginctl enable-linger ${user}`;
	}
	writeFileSync(AT_BOOT, "yes\n");
	return `Made the user service ${at.name} (${tilde(at.file)}), which starts Pi Roam ${when}.`;
}

/** Takes off the service of `boot`, if it is ours, and the answer: the next install asks again. */
function unboot() {
	const at = service();
	if (isOurs(at.file)) {
		if (at.kind === "systemd") systemctl("disable", `${at.name}.service`);
		rmSync(at.file);
		if (at.kind === "systemd") systemctl("daemon-reload");
		if (existsSync(`${AT_BOOT}.linger`)) spawnSync("loginctl", ["disable-linger", userInfo().username], { stdio: "ignore" });
		say(`Pi Roam no longer starts with this computer: ${tilde(at.file)} is gone.`);
	}
	rmSync(AT_BOOT, { force: true });
	rmSync(`${AT_BOOT}.linger`, { force: true });
}

/**
 * The model providers this machine has, in the order the first page offers it: Claude Code, Codex, Google AI Ultra. It reads only
 * whether each is signed in, never with what, and signs nothing in or out.
 */
function providers() {
	const has = (name) => spawnSync("sh", ["-c", 'command -v "$1"', "sh", name], { stdio: "ignore" }).status === 0;
	const run = (name, ...args) => spawnSync(name, args, { encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"] });
	let claude = "none";
	if (has("claude")) {
		const { stdout = "" } = run("claude", "auth", "status");
		try {
			claude = JSON.parse(stdout.slice(stdout.indexOf("{"))).loggedIn === true ? "ready" : "out";
		} catch {
			claude = "out";
		}
	}
	const codexAuth = join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "auth.json");
	const codex = has("codex") ? (run("codex", "login", "status").status === 0 ? "ready" : "out") : existsSync(codexAuth) ? "ready" : "none";
	const google = has("agy") || has("antigravity") || existsSync("/Applications/Antigravity.app") ? "ready" : "none";
	const rows = [
		[claude, { ready: "Claude Code: the `claude` command, signed in.", out: "Claude Code: the `claude` command, not signed in: `claude auth login` first.", none: "Claude Code: no `claude` command here." }],
		[codex, { ready: "Codex: signed in with ChatGPT.", out: "Codex: the `codex` command, not signed in.", none: "Codex: no login of the `codex` command here." }],
		[google, { ready: "Google AI Ultra: Antigravity is here. With that plan, Pi signs in to it itself (Google's trial for Pi runs until 9 January 2027).", none: "Google AI Ultra: no Antigravity here." }],
	];
	const first = rows.findIndex(([state]) => state === "ready");
	return [
		"Model providers on this machine:",
		...rows.map(([state, words], index) => `- ${words[state]}${index === first ? " Take this one." : ""}`),
		first === -1 ? "The first page lists every provider: a sign-in or a key." : "The first page sets it up with one click.",
		"ChatGPT and Google AI Ultra are used through Pi's own sign-in, which OpenAI and Google list Pi for.",
		"Claude Code: Anthropic meant its plans for its own apps; for other tools it prefers an API key and may count their use against usage credits instead of the plan (support.claude.com/en/articles/13189465).",
	];
}

/** How Pi Roam and Ultimate stand, in lines; changes nothing. */
function summary() {
	const { status, stdout } = spawnSync(process.env.PI_ROAM, ["status", ...target], { encoding: "utf8" });
	const field = (name) => new RegExp(`^\\s*${name}\\s+(.+)$`, "m").exec(stdout)?.[1];
	const runs = status === 0;
	const build = field("build");
	const roamLine = [
		`Pi Roam ${roam("--version").trim()}${build ? ` (build ${originalOf(build)})` : ""}`,
		isPatched() ? "with Ultimate's patches" : "without patches",
		runs ? "running" : `not running: \`pi-roam start${onPi}\``,
		...(existsSync(INSTALLED) ? ["installed by this command"] : []),
	].join(" · ");
	let release;
	try {
		release = JSON.parse(readFileSync(join(OURS, "release.json"), "utf8")).version;
	} catch {
		release = spawnSync("git", ["-C", OURS, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).stdout.trim();
	}
	const ultimateLine = [`Ultimate ${release}`];
	if (runs && sources().some(isFrom(PLUGINS))) {
		const own = plugins().filter(({ name, switch: now }) => name.startsWith("ultimate.") && now.on);
		const failing = own.filter(({ state }) => state !== "loaded");
		ultimateLine.push(`${own.length - failing.length} plugins running`);
		if (failing.length > 0) ultimateLine.push(`not running: ${failing.map(({ name, state }) => `${name} (${state})`).join(", ")}`);
	} else ultimateLine.push(runs ? `not on this Pi: \`${join(OURS, "ultimate")}${onPi}\` puts it there` : `in ${OURS}`);
	const failing = field("failing");
	return [roamLine, ultimateLine.join(" · "), ...(failing ? [`Failing: ${failing}`] : [])];
}

/** Claude Code's plugin alone, from our folder. Only once ours are off: of two with one name Pi Roam runs neither. */
function keepClaude() {
	try {
		roam("plugin", "install", CLAUDE_ALONE, "--yes");
	} catch (error) {
		throw new Failure(`Claude Code's plugin was to stay, as sessions may use its models, but it is off too. To add it: pi-roam plugin install ${CLAUDE_ALONE}${onPi}\n${error.message}`);
	}
	say(`Claude Code's plugin stays, as this Pi has a model provider of it in its settings, and sessions may use its models. It runs from ${tilde(dirname(OURS))}. To remove both:
  pi-roam plugin remove ${CLAUDE_ALONE}${onPi} && rm -rf ${dirname(OURS)}`);
}

/** Brings back the sources the install took off for ours; the commands that failed. */
function restore() {
	const failed = [];
	for (const label of noted()) {
		try {
			roam("plugin", "install", label, "--yes");
			say(`${label} is back, as before Ultimate.`);
		} catch {
			failed.push(`pi-roam plugin install '${label}'${onPi}`);
		}
	}
	return failed;
}

async function undo() {
	if (flag === "--patches") {
		if (!(await takeBack())) say("This Pi Roam has no patches of Ultimate. Nothing was changed.");
		return;
	}
	const { status } = spawnSync(process.env.PI_ROAM, ["status", ...target], { stdio: "ignore" });
	if (status !== 0) throw new Failure("Pi Roam doesn't run. Start it with `pi-roam`, then run this again: Ultimate's rights can only be taken back while it does.");
	if (!sources().some(isFrom(PLUGINS))) {
		unfetchFirst();
		// What is left of a full undo cut off: Pi Roam itself.
		if (flag === "--all") return say("Ultimate isn't on this Pi.");
		throw new Failure("this command didn't install Ultimate on this Pi. Nothing was changed. `undo --patches` takes off the patches of Pi Roam, if there are any.");
	}
	// The rights first: without our plugins nothing would hold them back, and nobody but an owner could find them.
	const answer = await setup({ undo: true });
	if (answer.kind !== "answer" || answer.value?.undone !== true)
		throw new Failure(
			answer.kind === "unknown"
				? `Ultimate's plugins are off, so its rights can't be taken back and nothing was removed. Turn them on, then run this again:\n  pi-roam plugin on ultimate.agent ultimate.setup${onPi}`
				: `Ultimate's rights could not be taken back, so its plugins stay: ${answer.error ?? answer.kind}`,
		);
	say("Ultimate is no Admin of this Pi any more, and its session is archived.");
	unboot();
	unlinkCommand();
	const usesClaude = answer.value.claude === true && plugins().some(({ name, switch: now }) => name === CLAUDE && now.on);
	roam("plugin", "remove", PLUGINS);
	say("Its plugins are off this Pi. Projects, sessions, models and what Ultimate remembered stay.");
	let failed = [];
	let keepsClaude = false;
	try {
		// Pi Roam goes too, from `ultimate`, where this command installed it.
		if (!(flag === "--all" && existsSync(INSTALLED))) {
			failed = restore();
			keepsClaude = usesClaude && !plugins().some(({ name }) => name === CLAUDE);
			if (keepsClaude) keepClaude();
		}
	} finally {
		await takeBack();
	}
	// Claude Code's plugin runs from this folder now, so it stays.
	if (keepsClaude) note([]);
	else {
		rmSync(BEFORE, { force: true });
		leave();
	}
	if (failed.length > 0) throw new Failure(`what this Pi had before Ultimate didn't come back. To bring it back:\n  ${failed.join("\n  ")}`);
}

/** Has the running Pi's setup give back now what Ultimate is to hold on it, and says what it found and did. */
async function repair() {
	const { status } = spawnSync(process.env.PI_ROAM, ["status", ...target], { stdio: "ignore" });
	if (status !== 0) throw new Failure(`Pi Roam doesn't run. Start it with \`pi-roam${onPi}\`, then run this again.`);
	const answer = await setup({}, "ultimate-repair");
	if (answer.kind === "unknown")
		throw new Failure(`this Pi's Ultimate can't repair yet, or its plugins are off. \`ultimate update${onPi}\` brings the newest; \`pi-roam plugin on ultimate.agent ultimate.setup${onPi}\` turns them on.`);
	if (answer.kind !== "answer") throw new Failure(`the setup could not repair it: ${answer.error ?? answer.kind}`);
	const { undone, held } = answer.value;
	if (undone) return say(`Ultimate was taken off this Pi with \`ultimate undo\`, so nothing was given back. \`ultimate${onPi}\` sets it up again.`);
	if (held.length === 0) return say("This Pi has no Ultimate above all projects with a session yet: nothing to repair. It comes once a model provider is chosen.");
	for (const { given } of held)
		say(given ? "Ultimate above all projects had lost its Admin role on this Pi. It has it again." : "Ultimate above all projects is Admin of this Pi, as it should be. Nothing was changed.");
}

try {
	if (command === "status") say(summary().join("\n"));
	else if (command === "repair") await repair();
	else await (command === "undo" ? undo() : install());
} catch (error) {
	console.error(`ultimate: ${error.message}`);
	process.exit(1);
}
