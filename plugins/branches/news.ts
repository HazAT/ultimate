// What the plugin tells a session: words for the agent, and the same as data, an entry of the plugin's own that the page
// draws as a card (`news-card.tsx`). The data is read back from the words, whose first ones are fixed: a report is stored
// as its id and its words alone. A new wording must still read the old.
// Data only, for any host.
import { branchesPlugin } from "./plugin.ts";

/** A branch as its starter hears of it. `session`: empty when it never got one. */
type Named = { readonly title: string; readonly session: string };

export type BranchNews =
	| { readonly kind: "task"; readonly text: string }
	| (Named & {
			readonly kind: "landed";
			readonly target: string;
			readonly sha: string;
			/** How the result differs from the task. */
			readonly divergence: string;
			/** Why it was not pushed as the owner wants; empty when it was, or nobody asked for it. */
			readonly unpushed: string;
	  })
	| (Named & { readonly kind: "concluded"; readonly note: string })
	| (Named & { readonly kind: "stopped"; readonly reason: string })
	/** To a branch that waited for this one: `what` became of it. */
	| (Named & { readonly kind: "waited"; readonly what: string })
	/** To the branch itself: an owner wants it to go on. */
	| { readonly kind: "again"; readonly by: string }
	| (Named & { readonly kind: "kept"; readonly reason: string; readonly unlanded: boolean })
	| { readonly kind: "not-landed"; readonly target: string; readonly reason: string; readonly output: string }
	| { readonly kind: "not-started"; readonly title: string; readonly reason: string; readonly output: string }
	/** From a branch at work, for its starter; both names empty for one not to be named there. It wakes nobody. */
	| (Named & { readonly kind: "note"; readonly text: string })
	| { readonly kind: "message"; readonly text: string }
	/** What the background checks did: `failed` wakes @ultimate, the others are notes. */
	| { readonly kind: "background"; readonly failed: boolean; readonly text: string };

type News<K extends BranchNews["kind"]> = Omit<Extract<BranchNews, { readonly kind: K }>, "kind">;

/** The plugin's messages in a transcript. */
export const NewsEntry = branchesPlugin.entry<BranchNews>("news");
/** A note, a branch's or of what became of one a thread started: a kind of its own, as it starts no run and asks for nothing (`../crew/asker.ts`). */
export const NoteEntry = branchesPlugin.entry<BranchNews>("note");

const UNPUSHED = "\nIt was not pushed: ";
const UNLANDED = "\nIts session can still commit and submit what should land. Only a person can discard the rest.";

/** Tells the starter that its branch landed. */
export function landedText({ title, session, target, sha, divergence, unpushed }: News<"landed">): string {
	return `The branch "${title}" (session ${session}) landed on ${target} as ${sha}.\nHow it differs from the task: ${divergence}${unpushed && UNPUSHED + unpushed}`;
}

/** Tells the starter that its branch was concluded: it won't land, or had nothing to. */
export function concludedText({ title, session, note }: News<"concluded">): string {
	return `The branch "${title}" (session ${session}) was concluded without a landing: ${note}`;
}

const RESTS =
	".\nIt doesn't go on by itself, and people soon see it as stuck. Settle it in this turn: conclude it if its work is done or not wanted, else write its session what to do next, or record with `wait` which branch it waits for.";
/** An earlier end, which stored messages still have. */
const RESTED = ".\nIt doesn't go on by itself. You hear if it does and lands.";

/** Tells the starter that its branch's session works no more, with nothing of it submitted. */
export function stoppedText({ title, session, reason }: News<"stopped">): string {
	return `The branch "${title}" (session ${session}) stopped before a landing: ${reason}${RESTS}`;
}

/** What a branch does once its wait is over. */
export const WAITED =
	"\nYour wait is over: go on with your task. If you can't, end your turn and say why; whoever started you hears that you stopped.";

/** Tells a branch what became of the one it waited for. */
export function waitedText({ title, session, what }: News<"waited">): string {
	return `You waited for the branch "${title}" (session ${session}): it ${what}.${WAITED}`;
}

const AGAIN = " asked you to go on with your task: you stopped before it was submitted or concluded.";

/** Tells a branch that stopped to go on. */
export const againText = ({ by }: News<"again">): string => `${by || "Somebody"}, an owner,${AGAIN}`;

/** Tells the starter that its finished branch is not cleaned up; `unlanded`: because of work that isn't on the target. */
export function keptText({ title, session, reason, unlanded }: News<"kept">): string {
	return `The branch "${title}" (session ${session}) is finished but kept: ${reason}${unlanded ? UNLANDED : ""}`;
}

/** Tells a branch that its submission failed, with the end of a command's output, if one ran. */
export function notLandedText({ target, reason, output }: News<"not-landed">): string {
	return [`Your submission did not land on ${target}: ${reason}.`, output].filter((part) => part !== "").join("\n\n");
}

/** Tells the starter that its branch could not start; `problem` is the reason, then any output on the next lines. */
export function notStartedText(title: string, problem: string): string {
	return `The branch "${title}" could not start: ${problem}`;
}

const NOTE = ". It is news: it started no run and wants no answer.\n\n";

/** A branch's own words to its starter. The title stands as JSON: no title or text can end it early and pass for another branch. */
export function noteText({ title, session, text }: News<"note">): string {
	return `Note from the branch ${JSON.stringify(title)} (session ${session})${NOTE}${text}`;
}

/** The same where the branch, by its id, is not to be named. */
export const privateNoteText = (branch: string, text: string): string =>
	`Note from a private branch you started (${branch})${NOTE}${text}`;

/** Goes before the id of a report that the main chat gets as a note, beside the thread that started the branch. */
const ASIDE = "aside:";
export const asideId = (id: string): string => `${ASIDE}${id}`;
export const isAside = ({ id }: { readonly id: string }): boolean => id.startsWith(ASIDE);

/** What the main chat's agent reads of such a report. */
export const asideText = (text: string): string =>
	`The thread of this chat that started this branch was told this too. It started no run here and wants no answer.\n\n${text}`;

/** What each kind of report tells, by how its id starts (`starting.ts`, `store-*.ts`). */
const KINDS: Readonly<Record<string, BranchNews["kind"]>> = {
	start: "task",
	"start-failed": "not-started",
	landed: "landed",
	"not-landed": "not-landed",
	concluded: "concluded",
	stopped: "stopped",
	waited: "waited",
	again: "again",
	kept: "kept",
	note: "note",
	background: "background",
	"background-note": "background",
};

/** What the report with `id` tells. */
export const newsKindOf = ({ id }: { readonly id: string }): BranchNews["kind"] =>
	KINDS[id.replace(ASIDE, "").split(":")[0]!] ?? "message";

/** How the message that the background checks failed begins. */
export const BACKGROUND_FAILED = "The background checks failed on ";
/** Goes before the id of what the background checks tell as a note. */
export const BACKGROUND_NOTE = "background-note:";

const NAMED = '^The branch "([\\s\\S]*?)" ';
const SESSION = `${NAMED}\\(session (\\S*)\\) `;
const LANDED = new RegExp(`${SESSION}landed on (\\S+) as ([0-9a-f]+)\\.\\nHow it differs from the task: ([\\s\\S]*)$`);
const CONCLUDED = new RegExp(`${SESSION}was concluded without a landing: ([\\s\\S]*)$`);
const STOPPED = new RegExp(`${SESSION}stopped before a landing: ([\\s\\S]*)$`);
const WAITED_FOR = /^You waited for the branch "([\s\S]*?)" \(session (\S*)\): it ([\s\S]*)$/;
const KEPT = new RegExp(`${SESSION}is finished but kept: ([\\s\\S]*)$`);
const NOTED = /^Note from (?:the branch ("(?:[^"\\]|\\.)*") \(session (\S*)\)|a private branch you started \(\S*\))/;
const NOT_LANDED = /^Your submission did not land on (\S+): ([\s\S]*?)\.?(?:\n\n([\s\S]*))?$/;
const NOT_STARTED = new RegExp(`${NAMED}could not start: (.*)(?:\\n([\\s\\S]*))?$`);

type Kind = BranchNews["kind"];
const READERS: { readonly [K in Kind]: (text: string) => BranchNews | undefined } = {
	task: (text) => ({ kind: "task", text }),
	message: (text) => ({ kind: "message", text }),
	background: (text) => ({ kind: "background", failed: text.startsWith(BACKGROUND_FAILED), text }),
	landed: (text) => {
		const [found, title = "", session = "", target = "", sha = "", rest = ""] = LANDED.exec(text) ?? [];
		if (found === undefined) return undefined;
		const at = rest.lastIndexOf(UNPUSHED);
		const divergence = at === -1 ? rest : rest.slice(0, at);
		const unpushed = at === -1 ? "" : rest.slice(at + UNPUSHED.length);
		return { kind: "landed", title, session, target, sha, divergence, unpushed };
	},
	concluded: (text) => {
		const [found, title = "", session = "", note = ""] = CONCLUDED.exec(text) ?? [];
		return found === undefined ? undefined : { kind: "concluded", title, session, note };
	},
	stopped: (text) => {
		const [found, title = "", session = "", rest = ""] = STOPPED.exec(text) ?? [];
		if (found === undefined) return undefined;
		const end = [RESTS, RESTED].find((each) => rest.endsWith(each)) ?? "";
		return { kind: "stopped", title, session, reason: rest.slice(0, rest.length - end.length) };
	},
	waited: (text) => {
		const [found, title = "", session = "", rest = ""] = WAITED_FOR.exec(text) ?? [];
		if (found === undefined) return undefined;
		return {
			kind: "waited",
			title,
			session,
			what: rest.endsWith(`.${WAITED}`) ? rest.slice(0, -WAITED.length - 1) : rest,
		};
	},
	again: (text) => {
		const end = `, an owner,${AGAIN}`;
		return text.endsWith(end) ? { kind: "again", by: text.slice(0, -end.length) } : undefined;
	},
	kept: (text) => {
		const [found, title = "", session = "", rest = ""] = KEPT.exec(text) ?? [];
		if (found === undefined) return undefined;
		const unlanded = rest.endsWith(UNLANDED);
		return { kind: "kept", title, session, reason: unlanded ? rest.slice(0, -UNLANDED.length) : rest, unlanded };
	},
	note: (text) => {
		const [head, title = '""', session = ""] = NOTED.exec(text) ?? [];
		if (head === undefined || !text.startsWith(NOTE, head.length)) return undefined;
		return { kind: "note", title: JSON.parse(title), session, text: text.slice(head.length + NOTE.length) };
	},
	"not-landed": (text) => {
		const [found, target = "", reason = "", output = ""] = NOT_LANDED.exec(text) ?? [];
		return found === undefined ? undefined : { kind: "not-landed", target, reason, output };
	},
	"not-started": (text) => {
		const [found, title = "", reason = "", output = ""] = NOT_STARTED.exec(text) ?? [];
		return found === undefined ? undefined : { kind: "not-started", title, reason, output };
	},
};

/**
 * What message `text` of the plugin's says, known to be a `kind`. Agents choose a branch's title and note, so words
 * alone never decide what a card claims.
 */
export const newsOf = (kind: Kind, text: string): BranchNews => READERS[kind](text) ?? { kind: "message", text };
