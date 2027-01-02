// What goes wrong on purpose. The server and a session's worker die by SIGKILL, as in a crash.
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { eventually, failingPlugins, labNamed } from "./labs.mjs";

const safely = (read) => {
	try {
		return read();
	} catch {
		return undefined;
	}
};

/** The pid of the process that has `session`'s store open. */
function workerOf(lab, session) {
	const store = join(lab.dir, "pi/workers", session);
	return readdirSync("/proc")
		.filter((pid) => /^\d+$/.test(pid) && safely(() => readFileSync(`/proc/${pid}/cmdline`, "utf8"))?.includes("src/worker.ts"))
		.find((pid) =>
			safely(() => readdirSync(`/proc/${pid}/fd`))?.some((fd) => safely(() => readlinkSync(`/proc/${pid}/fd/${fd}`))?.startsWith(store)),
		);
}

/** The keeper is the server's parent, so it does both and knows an end that nobody asked for. */
export async function keeper(lab, what) {
	const answer = await fetch(`http://127.0.0.1:${lab.model}/lab/${what}`, { method: "POST" });
	const said = await answer.text();
	if (!answer.ok) throw new Error(said);
	return JSON.parse(said);
}

/**
 * Waits until the lab's server answers and its plugins are loaded, at most `timeout` ms; plugins that don't run are an
 * error, as a server that is down at the end.
 */
export async function serving(lab, timeout = 60_000) {
	const answers = () => {
		const { port, serverPid } = labNamed(lab.id);
		return serverPid && fetch(`http://127.0.0.1:${port}/`).then(({ ok }) => ok, () => false);
	};
	await eventually("the lab's server to answer (it stays down after `lab fault kill-server` until `lab fault start-server`)", answers, timeout);
	const failing = failingPlugins(labNamed(lab.id));
	if (failing !== undefined) throw new Error(`the server answers, but these plugins don't run: ${failing}; \`lab log\``);
}

const FAULTS = {
	"kill-server": async (lab) => {
		const { killed } = await keeper(lab, "kill");
		if (killed === null) throw new Error("the server isn't running");
		await eventually("the server's end", () => labNamed(lab.id).serverPid === null);
		return { killed };
	},
	"start-server": async (lab) => {
		await keeper(lab, "start");
		await serving(lab);
		return { pid: labNamed(lab.id).serverPid };
	},
	"kill-worker": (lab, session) => {
		const pid = workerOf(lab, lab.sessions?.[session] ?? session);
		if (pid === undefined) throw new Error(`session ${session} has no worker running`);
		process.kill(Number(pid), "SIGKILL");
		return { killed: Number(pid) };
	},
};

export function fault(lab, name, ...args) {
	if (!Object.hasOwn(FAULTS, name)) throw new Error(`no fault ${name}: ${Object.keys(FAULTS).join(", ")}`);
	return FAULTS[name](lab, ...args);
}
