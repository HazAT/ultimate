// How a run's end reads: its duration, for people and agents alike, and the message its agent gets.
import { duration } from "../shared/duration.ts";
import { masked } from "../shared/secrets.ts";
import type { TestEnd } from "./contract.ts";

/** What the agent that started the run reads (English: prompts are never translated). */
export function endText({ outcome, reason, command, folder, ms, tail, log }: TestEnd): string {
	const head = {
		passed: `The test run passed (exit 0) in ${duration(ms)}.`,
		failed: `The test run failed: ${reason}, after ${duration(ms)}.`,
		"cut-off":
			reason !== ""
				? `${reason}, a person here, stopped the test run after ${duration(ms)}. It neither passed nor failed. Don't start the same again unless they ask for it.`
				: "The test run was cut off by a restart of Pi and its processes were ended. It neither passed nor failed: start it again if you still need the result.",
	}[outcome];
	return [
		head,
		`Command: ${command}`,
		`Folder: ${folder}`,
		log === "" ? "There is no log file: it could not be written." : `Full output: ${log}`,
		...(outcome === "cut-off" && reason === ""
			? []
			: [tail === "" ? "It printed nothing." : `The end of its output:\n${masked(tail)}`]),
	].join("\n");
}
