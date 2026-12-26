// The card in a person's Inbox: what an automation found, that it fails, or whether it is still needed. A request of Pi
// Roam's, so the Inbox and whom it reaches are Pi Roam's. Data only, for the server and the page.
import {
	arr,
	bool,
	EpochMs,
	int,
	invalid,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { AutomationId, News } from "./contract.ts";
import { messages } from "./messages.ts";
import { automationsPlugin } from "./plugin.ts";

/**
 * `news`: it found some. `over`: what it watched is, and it ended. `failed`: it could not look several times in a row.
 * `signedOut`: a sign-in is gone, and nobody said how to sign in. `needed`: nothing was found for long.
 */
const Kind = oneOf("news", "over", "failed", "signedOut", "needed");

export const Report = obj({
	session: SessionId,
	automation: AutomationId,
	/** The automation's name, and what it counts as news. */
	name: str(),
	rule: str(),
	kind: Kind,
	/** The run it is about; 0: none. */
	run: int(),
	/** What the model said of the news, why it said nothing though it was asked, or why the look failed. */
	line: str(),
	judged: bool(),
	/** Others wrote these. */
	news: arr(News),
	more: int(),
	/** Why the automation ended, in its script's words; empty: it goes on. */
	over: str(),
	/** How many looks failed, or for how many days nothing was found. */
	count: int(),
	/** When it pauses by itself unless somebody says that it is needed. */
	pausesAt: union([EpochMs, nul()]),
});
export type Report = Static<typeof Report>;

/** The most characters of what somebody writes on a card. */
export const WORDS_MAX = 4_000;

const Reply = obj({
	/** `hand`: its session's agent gets the news. `less`, `repair`: the agent gets their request. The last two are for `needed`. */
	act: oneOf("seen", "hand", "less", "repair", "keep", "end"),
	/** What somebody wants less of. */
	words: opt(str({ max: WORDS_MAX })),
});
export type Reply = Static<typeof Reply>;

const ACTS: Record<Report["kind"], readonly Reply["act"][]> = {
	news: ["seen", "hand", "less"],
	over: ["seen"],
	failed: ["seen", "repair"],
	signedOut: ["seen", "repair"],
	needed: ["keep", "end"],
};

/** Whether somebody has to do or answer something, or only to read it. */
export const waits = (kind: Report["kind"]) => kind === "signedOut" || kind === "needed";

export const ReportRequest = automationsPlugin.request("report", {
	version: 1,
	input: Report,
	answer: Reply,
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	// No agent hears of it unless somebody hands it over.
	notice: false,
	title: messages.message("kindTitle"),
	// Agents may read this line: it holds no word of others'.
	describe: ({ name, kind }) => DESCRIBED[kind](name),
	validateAnswer: ({ kind }, { act, words = "" }) => {
		if (!ACTS[kind].includes(act)) throw invalid("args", `automations: this card has no "${act}"`);
		if ((act === "less") !== (words.trim() !== "")) throw invalid("args", "automations: say what you want less of");
	},
	lasts: 90 * 86_400_000,
});

/** Whether a request in the Inbox is only to read: nobody waits for an answer. */
export const isToRead = ({ type, input }: { readonly type: string; readonly input: unknown }) =>
	type === ReportRequest.name && !waits((input as Report).kind);

/** The name of the automation a request comes from; `undefined`: from none. */
export const automationOf = ({ type, input }: { readonly type: string; readonly input: unknown }) =>
	type === ReportRequest.name ? (input as Report).name : undefined;

const DESCRIBED: Record<Report["kind"], (name: string) => string> = {
	news: (name) => `The automation “${name}” found news`,
	over: (name) => `The automation “${name}” ended`,
	failed: (name) => `The automation “${name}” can't look`,
	signedOut: (name) => `The automation “${name}” is signed out`,
	needed: (name) => `Is the automation “${name}” still needed?`,
};
