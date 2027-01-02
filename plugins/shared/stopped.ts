// Why a run ended without an answer, in words: what Branches tells of a branch that stopped, and what Ultimate above all
// projects lists of every session that stands so (`ultimate.crew`'s `stuck`). One definition for both.
import type { RunState } from "@earendil-works/pi-roam/v1/sessions";

/** The words for Pi Roam's code of why a run failed; it gives the detail apart. */
const CODES: Readonly<Record<string, string>> = {
	model_error: "the model answered with an error",
	no_model: "its model isn't available",
	interrupted: "it was cut off",
	restart_limit: "it was cut off by restarts again and again",
	turn_limit: "it took more steps than allowed",
	faulted: "it broke off with an error it can't go on from by itself",
	orphaned: "its task could not run any more",
};

/** What stopped `run`: its failure, with Pi Roam's code and its words, or a person's Stop; none where it works, rests or was reset. */
export function stopOf(
	run: RunState,
): { readonly kind: "failed"; readonly code: string; readonly why: string } | { readonly kind: "aborted" } | undefined {
	if (run.kind === "failed" && run.reason !== "reset")
		return { kind: "failed", code: run.reason, why: CODES[run.reason] ?? run.reason.replaceAll("_", " ") };
	if (run.kind === "stopped") return { kind: "aborted" };
	return undefined;
}
