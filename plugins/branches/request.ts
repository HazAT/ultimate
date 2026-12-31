// The request that asks an owner to let a branch land. Data only, for the server and the page.
import { admin, arr, int, obj, oneOf, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { Check } from "./contract.ts";
import { messages } from "./messages.ts";
import { branchesPlugin } from "./plugin.ts";

/** A changed file with its counts of lines; both -1 for a binary one. */
export const ChangedFile = obj({ path: str(), added: int(), removed: int() });
export type ChangedFile = Static<typeof ChangedFile>;

const LandingInput = obj({
	title: str(),
	/** The branch's session. */
	session: SessionId,
	/** The name of the session whose agent started it, and the people whose own words started it there; empty: not known. */
	startedIn: str(),
	askedBy: str(),
	/** How the result differs from the task, in the branch's own words. */
	divergence: str(),
	commit: str(),
	/** The name of the other machine the work was done on; empty: This device. */
	machine: str(),
	target: str(),
	/** The first of `count` changed files. */
	files: arr(ChangedFile),
	count: int(),
	added: int(),
	removed: int(),
	checks: arr(Check),
	setup: arr(str()),
	/** The remote the target is pushed to afterwards; empty: none. */
	push: str(),
	/** Run in the repository's folder once the target moved; empty: none. */
	after: str(),
	/** The command that shows the whole change on This device. */
	diff: str(),
});
export type LandingInput = Static<typeof LandingInput>;

/**
 * May this commit land on that target, with these checks? Raised by the server in the branch's name, one per owner:
 * Pi Roam gives requests by rung, so `to` names the owner, and the server looks at the owner flag again.
 */
export const LandingApproval = branchesPlugin.request("landing", {
	version: 3, // the command after a landing
	migrate: {
		input: (old) => ({ machine: "", after: "", ...(old as Partial<LandingInput>) }) as LandingInput,
		answer: () => ({}),
	},
	input: LandingInput,
	answer: obj({}),
	answeredBy: { atLeast: admin },
	raisedBy: "agents",
	workerRaise: true,
	// The branch hears the outcome in the plugin's own words.
	notice: false,
	title: messages.message("approvalTitle"),
	describe: ({ title, target }) => `Land “${title}” on ${target}`,
	waiting: "Waits for an owner",
});

const StoppedInput = obj({
	title: str(),
	/** The branch's session. */
	session: SessionId,
	kind: oneOf("failed", "aborted", "idle"),
	reason: str(),
	/** What the failure itself says; empty: nothing. */
	detail: str(),
	/** As a landing's. */
	startedIn: str(),
	askedBy: str(),
});
export type StoppedRequestInput = Static<typeof StoppedInput>;

/**
 * A branch stopped: shall it go on? An answer has it go on, a decline leaves it; taken back once it goes on, lands or is
 * concluded. One per owner, as a landing's.
 */
export const StoppedRequest = branchesPlugin.request("stopped", {
	version: 1,
	input: StoppedInput,
	answer: obj({}),
	answeredBy: { atLeast: admin },
	raisedBy: "agents",
	workerRaise: true,
	// Settling it starts no run by itself: the branch hears of a yes in the plugin's own words.
	notice: false,
	title: messages.message("stoppedTitle"),
	describe: ({ title, reason }) => `“${title}” stopped: ${reason}`,
	waiting: "Waits for an owner",
});
