// TRIAL ONLY, taken out before landing: one rule through `../shared/rule.ts`, to measure it with real models.
import { readCommand } from "../shared/command-words.ts";
import type { AnyRule } from "../shared/rule.ts";

/** A sleep this long, in seconds, holds a run for nothing. */
const LONG = 30;

export const RULES: readonly AnyRule[] = [
	{
		name: "no-sleep",
		tool: "bash",
		replaces: ["Never wait, poll or sleep in a run"],
		check: ({ arguments: { command } }) => {
			if (typeof command !== "string") return undefined;
			// What a heredoc writes is no sleep of this command.
			const run = readCommand(command)
				.steps.flatMap(({ heredocs }) => heredocs.map(({ body }) => body))
				.reduce((text, body) => text.replace(body, ""), command);
			const seconds = Math.max(0, ...[...run.matchAll(/\bsleep\s+(\d+)/g)].map(([, n]) => Number(n)));
			if (/\b(?:while|until|for)\b[\s\S]*\bsleep\b/.test(run)) return "a loop that sleeps";
			return seconds >= LONG ? `a sleep of ${seconds} s` : undefined;
		},
		act: {
			refuse:
				"Refused by a rule: a sleep of 30 s or more, or a loop that sleeps, holds your run and wakes nobody. For what wakes nobody by itself, start a command that waits for it with `ultimate__crew__tools__test` and end your turn: its end wakes you. If this sleep is really needed, make the same call again and it runs.",
		},
	},
];
