// `node time-limit.mjs <minutes> <command> [argument]…`, for `run-tests.sh`: runs the command with this terminal and answers its exit
// code. One still running after that time hangs: it is ended with everything it started, and this says so and exits with 124.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { constants } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

const [minutes, command, ...args] = process.argv.slice(2);
// What the command starts inherits this. It finds a server in a process group of its own whose parent is gone.
const mark = `ULTIMATE_TIME_LIMIT=${randomUUID()}`;
const [name, value] = mark.split("=");
const child = spawn(command, args, { stdio: "inherit", env: { ...process.env, [name]: value } });
const ended = new Promise((resolve) => child.once("exit", (code, signal) => resolve(code ?? 128 + constants.signals[signal])));
// Ctrl-C reaches the command too, and its end is this one's.
process.on("SIGINT", () => {});

const read = (pid, file) => {
	try {
		return readFileSync(`/proc/${pid}/${file}`, "utf8");
	} catch {
		return ""; // It ended, or is a browser's, which can't be read: its parent tells.
	}
};

/** What the command started and still runs: its descendants, and whatever has the mark. */
function running() {
	const all = readdirSync("/proc").filter((pid) => /^\d+$/.test(pid)).flatMap((pid) => {
		const stat = read(pid, "stat");
		// After the name in parentheses, which may hold spaces.
		const [state, parent] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
		return stat === "" || state === "Z" ? [] : [{ pid: Number(pid), parent: Number(parent) }];
	});
	const found = new Set(all.filter(({ pid }) => pid === child.pid || read(pid, "environ").split("\0").includes(mark)).map(({ pid }) => pid));
	// A set's loop also visits what is added meanwhile.
	for (const pid of found) for (const one of all) if (one.parent === pid) found.add(one.pid);
	return [...found];
}

const limit = setTimeout(async () => {
	const commands = running().map((pid) => read(pid, "cmdline").split("\0").filter(Boolean));
	const files = commands.flat().filter((arg) => /\.test\.tsx?$/.test(arg) && !arg.includes("*"));
	const left = files.length > 0 ? files : commands.map((words) => words.join(" ").slice(0, 200));
	child.removeAllListeners("exit");
	let pids = running();
	for (const end = Date.now() + 10_000; pids.length > 0 && Date.now() < end; pids = running()) {
		for (const pid of pids) {
			try {
				process.kill(pid, "SIGKILL");
			} catch {} // It ended by itself.
		}
		await sleep(50);
	}
	console.error(`\nThe test run was ended because it hung: it still ran after ${minutes} minutes. No test failed because of this.`);
	console.error(files.length > 0 ? "Test files that were still running:" : "No test file was running any more, only:");
	for (const line of new Set(left)) console.error(`  ${line}`);
	if (pids.length > 0) console.error(`These processes could not be ended: ${pids.join(", ")}`);
	process.exit(124);
}, minutes * 60_000);

const code = await ended;
clearTimeout(limit);
process.exit(code);
