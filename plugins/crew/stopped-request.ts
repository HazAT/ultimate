// The card that asks the owners whether Ultimate above all projects shall start agents whose runs failed again
// (`stopped-watch.ts`). Data only, for the server and the page.
import { admin, arr, EpochMs, int, obj, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { crewPlugin } from "./plugin.ts";

/** One agent as the card names it: `detail` is the start of its failure's text, empty where Ultimate's chat may not hold it. */
export const StoppedAgent = obj({
	session: SessionId,
	title: str(),
	project: str(),
	code: str(),
	reason: str(),
	detail: str(),
	since: EpochMs,
});
export type StoppedAgent = Static<typeof StoppedAgent>;

export const StoppedAgentsInput = obj({
	sessions: arr(StoppedAgent),
	/** How many branches' stops wait in Branches' own cards, which this one leaves to them. */
	branches: int({ min: 0 }),
});
export type StoppedAgentsInput = Static<typeof StoppedAgentsInput>;

/**
 * Agents stopped, their runs failed: shall Ultimate start them again once the cause is mended? A yes wakes Ultimate in the
 * owner's name, a decline leaves them; taken back once they go on, or others stop too (a new card names them all).
 */
export const StoppedAgents = crewPlugin.request("stopped-agents", {
	version: 1,
	input: StoppedAgentsInput,
	answer: obj({}),
	answeredBy: { atLeast: admin },
	raisedBy: "agents",
	workerRaise: true,
	// Settling it starts no run by itself: Ultimate hears of a yes in the owner's own name.
	notice: false,
	title: messages.message("stoppedTitle"),
	describe: ({ sessions }) =>
		sessions.length === 1 ? `An agent stopped: ${sessions[0]!.title}` : `${sessions.length} agents stopped`,
	waiting: "Waits for an owner",
});
