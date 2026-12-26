// A command an agent runs without a `timeout` ends after a while, with a reason the agent reads: Pi Roam sets no limit,
// and one that hangs would keep the agent waiting for good.
import { described, num } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { crewPlugin } from "./plugin.ts";

/** How long a command without a `timeout` may take, in seconds. */
const LIMIT = 600;
const MINUTES = LIMIT / 60;

const BEFORE = `Without a \`timeout\` a command ends after ${MINUTES} minutes: name a longer one, in seconds, for what takes long, such as a build, a whole test suite or a render.`;
const AFTER = `Ended after ${MINUTES} minutes, as no \`timeout\` was given. If it was just slow, run it again with a longer \`timeout\` (in seconds). If it hung, find out why first.`;

/** How Pi Roam's own words for it begin. */
const TIMED_OUT = `Command timed out after ${LIMIT} seconds`;

/** Pi Roam's `bash` with that limit, for every agent of this Pi, helpers and scripts in code mode too. */
export function commandLimit() {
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
							const given = args as { readonly timeout?: number };
							if (given.timeout !== undefined) return bash.execute(args, api, context);
							let spilled = "";
							const listening: typeof api = {
								...api,
								diagnostic: (told) => {
									if (told.code === "full_output") spilled = told.message;
									return api.diagnostic(told);
								},
							};
							try {
								return await bash.execute({ ...given, timeout: LIMIT }, listening, context);
							} catch (error) {
								const [before, more] = error instanceof Error ? error.message.split(TIMED_OUT) : [];
								if (before !== "" || more === undefined) throw error;
								// A newer Pi Roam goes on, when the shell had ended and only what it left behind still ran.
								const message = AFTER + more.replace(/^\./, "");
								const { text, truncated } = api.retainedOutput();
								// A script gets an answer as from any command that failed: of an error it would see the words alone,
								// not the output. 124 is what `timeout` exits with.
								const output = [text.trimEnd(), spilled, message].filter(Boolean).join("\n\n");
								return {
									isError: true,
									structuredOutput: { output, truncated, exitCode: 124 },
									diagnostics: [{ severity: "error", code: "timeout", message }],
								};
							}
						},
					};
				},
			},
		],
	});
}
