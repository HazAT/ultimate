// What doesn't run as it should after a load, read from Pi Roam's own records each time, so that nothing is lost when the
// load replaced this plugin too.
import { createHash } from "node:crypto";
import type {
	AppliedHost,
	ApplyRecord,
	EpochMs,
	FailedPlugin,
	HostFailures,
	PageError,
} from "@earendil-works/pi-roam/v1";
import type { CutSession, LoadProblem } from "./contract.ts";
import type { ObjectFailure } from "./objects.ts";

/** Pi Roam's records of what runs. */
export type Seen = {
	readonly failures: readonly HostFailures[];
	readonly pageErrors: readonly PageError[];
	readonly lastApply: ApplyRecord | null;
	/** What a plugin of ours that doesn't answer said, by its name. */
	readonly silent: ReadonlyMap<string, string>;
	/** Objects of a plugin of ours that loaded and failed to start since (`objects.ts`). */
	readonly objects: readonly ObjectFailure[];
};

/** The most characters of a message's lines. */
const MOST = 4_000;

/** One thing that fails, by what it is told apart with: the same plugin failing in the same place is the same problem. */
export type Problem = {
	readonly key: string;
	readonly lines: string;
	/** The session that was only cut off. */
	readonly cut?: string;
};

/** What Pi Roam says of a session's process that lost its link or was killed: its code didn't end it, as `exited (code 1)` would say. */
const CUT =
	/^(?:write (?:EPIPE|ECONNRESET)|channel closed|unavailable: runner: (?:lost its link .*|exited \(SIGKILL\)))$/i;

/**
 * The sessions among a load's `hosts` that were only cut off: each starts again by itself. None where no session took the
 * new code: code that ends every session's process looks the same.
 */
function cutOff(step: string, hosts: readonly AppliedHost[]): ReadonlySet<AppliedHost> {
	if (step !== "workers" || !hosts.some(({ kind }) => kind === "reloaded")) return new Set();
	return new Set(hosts.filter((host) => host.kind === "failed" && CUT.test(host.lines.join("\n"))));
}

/**
 * Whether `lastApply` was the load of `folder`: the newest of all repositories' loads (`loads`, each by its folder and when
 * it began), begun before it settled. Its sessions and steps are no plugin's, so they are that repository's alone to tell:
 * another one's @ultimate would hear of a load it had nothing to do with, under its own older commit. One that began a
 * load since has told them already, or never will: nobody else takes them over.
 */
export function ownApply(
	lastApply: ApplyRecord | null,
	folder: string,
	loads: readonly { readonly folder: string; readonly at: EpochMs }[],
): boolean {
	const newest = loads.reduce<(typeof loads)[number] | undefined>(
		(a, b) => (a === undefined || b.at > a.at ? b : a),
		undefined,
	);
	return lastApply !== null && newest?.folder === folder && newest.at <= lastApply.appliedAt;
}

/** Where a plugin fails, by the kind of host. */
const WHERE = { server: "on the server", web: "on the page", session: "in sessions" };

/**
 * Plugins whose session code didn't build in the last load, if that was since `since`, while no session ran to say so.
 * Pi Roam names them from 1.12 on.
 */
function unbuilt(lastApply: ApplyRecord | null, since: EpochMs): readonly FailedPlugin[] {
	const steps: readonly { readonly name: string; readonly unreported?: readonly FailedPlugin[] }[] =
		lastApply !== null && lastApply.appliedAt >= since ? lastApply.steps : [];
	return steps.flatMap(({ name, unreported }) => (name === "workers" ? (unreported ?? []) : []));
}

/** Pi Roam's names of those of `plugins`, loaded at `since`, that don't load, or load and don't answer. */
export function failingOf(
	{ failures, lastApply, silent, objects }: Omit<Seen, "pageErrors">,
	plugins: ReadonlyMap<string, string>,
	since: EpochMs,
): ReadonlySet<string> {
	const failing = [...failures.flatMap(({ failed }) => failed), ...unbuilt(lastApply, since)].map(
		({ plugin }) => plugin,
	);
	const stopped = new Set(objects.map(({ plugin }) => plugin));
	const quiet = [...plugins].filter(([, name]) => silent.has(name) || stopped.has(name)).map(([plugin]) => plugin);
	return new Set([...failing, ...quiet].filter((plugin) => plugins.has(plugin)));
}

/**
 * What fails of `plugins` (Pi Roam's names of them, with ours) since they were loaded at `since`; the last apply's sessions
 * and steps, which name no plugin, only where it was this repository's load (`own`, see `ownApply`).
 * Of a page's errors only those an owner's page hit while drawing: the text is the page's, and an agent reads it.
 */
export function problemsOf(
	{ failures, pageErrors, lastApply, silent, objects }: Seen,
	plugins: ReadonlyMap<string, string>,
	since: EpochMs,
	own = true,
): readonly Problem[] {
	const found = new Map<string, string>();
	const cut: Problem[] = [];
	const add = (key: string, lines: string) => found.has(key) || found.set(key, lines);
	const failing = new Set<string>();
	const fails = (where: string, failed: readonly FailedPlugin[]) => {
		for (const { plugin, lines } of failed) {
			const name = plugins.get(plugin);
			if (name === undefined) continue;
			// Every session's process says the same.
			add(`${name} ${where}`, [`${name} ${where}:`, ...lines].join("\n"));
			failing.add(name);
		}
	};
	for (const { host, failed } of failures) fails(WHERE[host.kind], failed);
	fails(WHERE.session, unbuilt(lastApply, since));
	if (own && lastApply !== null && lastApply.appliedAt >= since) {
		for (const { name, hosts } of lastApply.steps) {
			const lost = cutOff(name, hosts);
			// Most sessions say the same, but not all.
			const said = new Set<string>();
			for (const host of hosts) {
				if (host.kind !== "failed") continue;
				if (lost.has(host)) cut.push({ key: `cut ${host.host}`, lines: "", cut: host.host });
				else said.add(host.lines.join("\n"));
			}
			if (said.size > 0) add(`step ${name}`, [`${name}:`, ...said].join("\n"));
		}
		const { stopped } = lastApply;
		if (stopped !== null) add("stopped", [`stopped at the step ${stopped.step}:`, ...stopped.lines].join("\n"));
	}
	for (const { plugin, kind, owner, message, where, last } of pageErrors) {
		const name = plugin === null ? undefined : plugins.get(plugin);
		if (name !== undefined && owner && kind === "render" && last >= since)
			add(`${name} drawing`, `${name} on the page, while drawing: ${message}${where === null ? "" : ` (${where})`}`);
	}
	const ours = new Set(plugins.values());
	// A Pi Roam that names the server's broken objects lists their plugin as failing there already, with their words.
	for (const { object, plugin, where, error } of objects)
		if (ours.has(plugin) && !found.has(`${plugin} ${WHERE[where]}`))
			add(`${object} ${where}`, objectLine({ object, plugin, where, error }));
	for (const [name, said] of silent)
		if (ours.has(name) && !failing.has(name))
			add(`${name} silent`, `${name} is loaded and does not answer:\n${said}`);
	return [...[...found].map(([key, lines]) => ({ key, lines })), ...cut];
}

/** An object that failed to start, in a line. */
const objectLine = ({ object, plugin, where, error }: Omit<ObjectFailure, "at">) =>
	`${plugin} loaded, and its ${object} fails to start ${WHERE[where]}: ${error.slice(0, 600)}`;

/** What went wrong, in words. */
export const wordsOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** `problems` as one message's lines. */
export const linesOf = (problems: readonly Problem[]) =>
	problems
		.map(({ lines }) => lines)
		.join("\n")
		.slice(0, MOST);

/** Identifies a message about `commit` and the problems of these keys: a session takes it once, also after a restart. */
export const messageId = (kind: LoadProblem["kind"], commit: string, keys: readonly string[]) =>
	`${kind}:${commit}:${createHash("sha256")
		.update(JSON.stringify([...keys].sort()))
		.digest("hex")
		.slice(0, 16)}`;

/** What a card without `LoadProblem.cut` in its code shows of sessions that were only cut off. */
export const CUT_LINES =
	"A session lost its connection during the load and restarts by itself. There is nothing to repair.";

/** What @ultimate in session `own` reads (English: prompts are never translated). */
export function problemText({ kind, commit, lines, cut, landed }: LoadProblem, copy: string, own: string): string {
	const what = landed === undefined ? commit : `${commit} (${landed})`;
	if (kind === "loaded")
		return `What landed as ${what} is loaded into this Pi, and all of it runs. There is nothing to do about it.`;
	if (kind === "restart")
		return [
			`What landed as ${commit} brought other versions of npm packages, and not every plugin may run with them yet:`,
			lines,
			"Tell the person here, and that a restart of this Pi loads them. It cuts off what runs: they say when. Don't restart it yourself.",
		].join("\n\n");
	const lost = cut === undefined ? [] : [cutText(cut.sessions, own)];
	if (cut?.alone)
		return [
			`What landed as ${what} was loaded into this Pi.`,
			...lost,
			"Plugins still marked as changed are applied once more after some minutes, by themselves.",
		].join("\n\n");
	const head =
		kind === "waiting"
			? `What landed as ${commit} is not loaded into this Pi: the old code runs. It is loaded once this is solved:`
			: `What landed as ${what} was loaded into this Pi and something fails. Where new code fails to load, the old one runs on until a restart:`;
	return [
		head,
		lines,
		"This is about the Pi you run in. Have it repaired now, as the repository's AGENTS.md says (“Repairing the Pi from inside”), and tell the person here what broke.",
		...lost,
		...(copy === "" ? [] : [`The stored data from before the load is in ${copy}.`]),
	].join("\n\n");
}

function cutText(sessions: readonly CutSession[], own: string): string {
	const names = sessions.map(({ session, title, project }) => {
		if (session === "") return "- a session that not everyone who reads here may open: say no more of it here";
		if (session === own) return "- this session, yours";
		return `- "${title}", session ${session}${project === undefined ? "" : `, in another project, "${project}"`}`;
	});
	return [
		"These sessions lost their connection during the load and restart by themselves; a tool call under way there may have been cut off:",
		...names,
		"There is nothing to repair or to revert about that. Look whether each goes on, and have a coordinator repeat a call that was cut off. If one doesn't come back, what landed may be why: tell the person here.",
	].join("\n");
}
