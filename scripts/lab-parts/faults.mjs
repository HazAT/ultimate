// What goes wrong on purpose. The server and a session's worker die by SIGKILL, as in a crash.
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { eventually, labNamed } from "./labs.mjs";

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

export const FAULTS = {
	"kill-server": async (lab) => {
		const { killed } = await keeper(lab, "kill");
		if (killed === null) throw new Error("the server isn't running");
		await eventually("the server's end", () => labNamed(lab.id).serverPid === null);
		return { killed };
	},
	"start-server": async (lab) => {
		await keeper(lab, "start");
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
