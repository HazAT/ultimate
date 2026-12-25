// How a run's end reads: its duration, for people and agents alike, and the message its agent gets.
import type { TestEnd } from "./contract.ts";

/** "850 ms", "42 s", "2 min 5 s". */
export function duration(ms: number): string {
	if (ms < 1_000) return `${ms} ms`;
	const seconds = Math.round(ms / 1_000);
	return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** What the agent that started the run reads (English: prompts are never translated). */
export function endText({ outcome, reason, command, folder, ms, tail, log }: TestEnd): string {
	const head = {
		passed: `The test run passed (exit 0) in ${duration(ms)}.`,
		failed: `The test run failed: ${reason}, after ${duration(ms)}.`,
		"cut-off":
			reason !== ""
				? `${reason}, a person here, stopped the test run after ${duration(ms)}. It neither passed nor failed. Don't start the same again unless they ask for it.`
				: "The test run was cut off by a restart of Pi or of its Crew plugin and its processes were ended. It neither passed nor failed: start it again if you still need the result.",
	}[outcome];
	return [
		head,
		`Command: ${command}`,
		`Folder: ${folder}`,
		log === "" ? "There is no log file: it could not be written." : `Full output: ${log}`,
		...(outcome === "cut-off" && reason === ""
			? []
			: [tail === "" ? "It printed nothing." : `The end of its output:\n${tail}`]),
	].join("\n");
}
