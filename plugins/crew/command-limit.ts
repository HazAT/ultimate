// A command an agent runs without a `timeout` ends after a while, with a reason the agent reads: Pi Roam sets no limit,
// and one that hangs would keep the agent waiting for good. Any command, one with a long `timeout` too, ends once it has
// printed nothing while its processes did no work for a while (`../shared/activity.ts`): it hangs. While it works, the
// server hears so, as the agent's run shows no step meanwhile (`./watch.ts`).
import { described, num, withCancel } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { commandsOf, withArgument, workOf } from "../shared/activity.ts";
import type { CommandClock } from "../shared/command-clock.ts";
import { crewPlugin } from "./plugin.ts";

/** How long a command without a `timeout` may take, in seconds. */
const LIMIT = 600;
const MINUTES = LIMIT / 60;

/** How long a command may print nothing while its processes do no work, in ms. */
const IDLE = 20 * 60_000;

/** How often its processes are looked at, in ms. */
const LOOK = 60_000;

const BEFORE = `Without a \`timeout\` a command ends after ${MINUTES} minutes: name a longer one, in seconds, for what takes long, such as a build, a whole test suite or a render.`;
const AFTER = `Ended after ${MINUTES} minutes, as no \`timeout\` was given. If it was just slow, run it again with a longer \`timeout\` (in seconds). If it hung, find out why first.`;
const HUNG = `Ended: for ${IDLE / 60_000} minutes it printed nothing, and its processes did no work (no CPU, no reading or writing), whatever its \`timeout\`. It hung: find out why before you run it again. Something that waits on purpose has to say so now and then, by printing.`;

/** How Pi Roam's own words for it begin. */
const TIMED_OUT = `Command timed out after ${LIMIT} seconds`;

/** Told while a command works, at most once a `LOOK`. */
export type Working = (conversation: ConversationKey) => void;

/** Pi Roam's `bash` with these limits, for every agent of this Pi, helpers and scripts in code mode too. */
export function commandLimit(working: Working) {
	return defineExtension({
		name: crewPlugin.id("command-limit"),
		wraps: [
			{
				kind: "tool",
				tool: "bash",
				wrap: (bash) => {
					const parameters = bash.parameters as { readonly properties: object };
					const timeout = described(num(), `Timeout in seconds (${LIMIT} when left out)`);
					return {
						...bash,
						description: bash.description.replace("Optionally provide a timeout in seconds.", BEFORE),
						parameters: { ...parameters, properties: { ...parameters.properties, timeout } },
						execute: async (args, api, context) => {
							const given = args as { readonly timeout?: number; readonly command?: unknown };
							let spilled = "";
							let heard = Date.now();
							const watched: typeof api = {
								...api,
								output: (chunk, skipped) => {
									heard = Date.now();
									api.output(chunk, skipped);
								},
								diagnostic: (told) => {
									if (told.code === "full_output") spilled = told.message;
									return api.diagnostic(told);
								},
							};
							/** The answer of one that failed, with the output so far: a script sees no output of an error. */
							const ended = (message: string, code: string) => {
								const { text, truncated } = api.retainedOutput();
								const output = [text.trimEnd(), spilled, message].filter(Boolean).join("\n\n");
								return {
									isError: true,
									// 124 is what `timeout` exits with.
									structuredOutput: { output, truncated, exitCode: 124 },
									diagnostics: [{ severity: "error", code, message } as const],
								};
							};
							// For its card, which counts how long it runs and how long it may: Pi Roam's page knows neither.
							const clock: CommandClock = { startedAt: Date.now(), timeout: given.timeout ?? LIMIT };
							await api.details(clock, context);
							const { context: watching, cancel } = withCancel(context);
							let hung = false;
							const command = typeof given.command === "string" ? given.command : "";
							const conversation = conversationKey(api.conversationId);
							const looking = look(
								command,
								() => heard,
								conversation,
								working,
								() => {
									hung = true;
									cancel();
								},
							);
							try {
								if (given.timeout !== undefined) return await bash.execute(args, watched, watching);
								return await bash.execute({ ...given, timeout: LIMIT }, watched, watching);
							} catch (error) {
								if (hung && context.abortSignal?.aborted !== true) return ended(HUNG, "hung");
								if (given.timeout !== undefined) throw error;
								const [before, more] = error instanceof Error ? error.message.split(TIMED_OUT) : [];
								if (before !== "" || more === undefined) throw error;
								// A newer Pi Roam goes on, when the shell had ended and only what it left behind still ran.
								return ended(AFTER + more.replace(/^\./, ""), "timeout");
							} finally {
								clearInterval(looking);
							}
						},
					};
				},
			},
		],
	});
}

/**
 * Looks at `command`'s processes now and then: `hung` once it printed nothing and they did no work for `IDLE`, `working`
 * while it does. One whose work can't be seen here, as on another machine, counts as working: nobody can tell.
 */
function look(
	command: string,
	heardAt: () => number,
	conversation: ConversationKey,
	working: Working,
	hung: () => void,
): ReturnType<typeof setInterval> {
	const before = new Set(commandsOf(process.pid));
	let roots: number[] = [];
	let work: string | undefined;
	let worked = Date.now();
	const looking = setInterval(() => {
		const now = Date.now();
		// Pi Roam runs it as `bash -c <command>`, a child of this worker, in a process session of its own; bash may have become
		// the one program it runs. Commands started beside it at the same time count with it: none is ended for another.
		if (roots.length === 0) {
			const started = commandsOf(process.pid).filter((pid) => !before.has(pid));
			const named = withArgument(started, (arg) => arg === command || arg.endsWith(`\n${command}`));
			roots = command !== "" && named.length > 0 ? named : started;
		}
		const seen = roots.length === 0 ? undefined : workOf(roots);
		if (seen !== work) worked = now;
		work = seen;
		const sign = Math.max(worked, heardAt());
		if (seen === undefined || now - sign < 2 * LOOK) working(conversation);
		else if (now - sign >= IDLE) hung();
	}, LOOK);
	looking.unref();
	return looking;
}
