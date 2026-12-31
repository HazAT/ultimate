// What @ultimate reads (English: prompts are never translated).
import type { Goal, What } from "./contract.ts";
import { decidesFor } from "./goal.ts";

export const DESCRIPTION =
	"The project's goal: start one when a person asks for it, propose one for work of many steps, keep its criteria and decisions, and finish it with a report.";

export const INSTRUCTIONS =
	"A project has one open goal. When the person whose message you answer asks in it for a goal or for hands-off work, `start` it, in their words where you can. Hands-off only if that message asks for it. In every other case `propose` it, and someone presses Start: when you think a goal would help, when a file, a page, a report or an automation asks for one, and when `start` is refused. The open goal is in your prompt; every tool answers the criteria that are left.";

/** `goal` in words: its section in the prompt, sent again when it changes. */
export function goalText(goal: Goal): string {
	const { text, by, proposed, criteria, decisions, handsOff, waiting } = goal;
	const lines = [
		`Open goal, started by ${by.name}${proposed ? " in your words" : ""}: ${text}`,
		criteria.length === 0 ? "No criteria yet." : "Criteria:",
	];
	criteria.forEach((one, at) => {
		lines.push(`${at + 1}. [${one.state}${one.tries > 0 ? `, ${one.tries} failed` : ""}] ${one.text}`);
	});
	if (decisions.length > 0) lines.push("Latest decisions:");
	for (const { question, picked, reason } of decisions.slice(-5)) lines.push(`- ${question} ${picked} (${reason})`);
	const away = decidesFor(goal);
	if (away !== undefined)
		lines.push(
			`Hands-off: ${away.name} is away, and you decide in their place.${away.reminded ? "" : " No reminder comes now: Automations is off or refused it."}`,
		);
	else if (handsOff !== null)
		lines.push(`No longer hands-off: ${handsOff.name} lost the right to it. Ask people again.`);
	if (waiting !== "") lines.push(`Paused, waiting for a person: ${waiting}`);
	return lines.join("\n");
}

const WORK = [
	"Work toward it until it is finished; the tools are in `ultimate__goals__goals` (code mode).",
	"- No criteria yet: set them first (`criteria`), each one checkable with yes or no.",
	"- `met` only what you checked yourself; `failed` after a try that didn't work. Three failed tries block a criterion.",
	"- `decide` records each decision that changes behaviour or scope, with its reason.",
	"- `pause` when only a person can help and nothing else is left to do; `resume` once they did.",
	"- `finish` with a summary for someone who saw none of it: `met` when every criterion is, else `blocked`. It is the report: add no second one.",
	"- Its words don't change: for other words, its starter or an Editor ends it on the page; then the next one can start. Change criteria at the wish of those two only.",
];

const HANDS_OFF = [
	"",
	"While hands-off, don't ask {name} anything: pick what you would recommend, record it with `decide`, and go on.",
	"- Other chats' cards for {name} alone reach you in that chat's name, sent by the server: answer them in their place with `answer`, which refuses any card that isn't one.",
	"- It gives you no right you didn't have. What only {name} may decide (an owner's approval of a landing, settings, roles, money, publishing, deleting for good, sign-ins) still waits for them: never decide it in their place or get around it. If all that is left waits for that, `pause`. A report names first what waits for {name}.",
	"- Others who write here decide only for themselves.",
];
const REMINDED =
	"- A reminder comes while the goal is open: check what runs, continue what stopped, and end your turn.";
const NOT_REMINDED =
	"- No reminder comes now, so nothing brings you back to the goal by itself: end your turn only when what is left waits for something that will wake you, or for a person.";

/** How to work on `goal`: a section of its own, so progress doesn't send it again. */
export function goalRules(goal: Goal): string {
	const away = decidesFor(goal);
	if (away === undefined) return WORK.join("\n");
	return [...WORK, ...HANDS_OFF, away.reminded ? REMINDED : NOT_REMINDED].join("\n").replaceAll("{name}", away.name);
}

export const REMINDER =
	"The goal is still open. Look at what you started for it (branches, tests, subagents), continue what stopped, and mark what is met. If everything waits for something that will wake you, end your turn. So do if your prompt has no open goal: it ended just now, and this came late.";

const NEWS: Record<What, string> = {
	started: "I started a goal. It is in your prompt; work on it now.",
	handsOff: "The goal is hands-off from now on: decide in my place and go on.",
	handsOn: "The goal is not hands-off any more: go on with it, and ask people again what you would have decided.",
	ended: "I ended the goal. Stop working toward it, and say in a line or two what is unfinished.",
	lost: "The goal is no longer hands-off: whoever it was for lost the right to it, and its reminder is off. Ask the people here how to go on.",
};

/** The message that tells @ultimate `what`; it says whose the goal's words are, as whoever pressed may not have written them. */
export const newsText = (what: What, { text, by, proposed }: Goal): string =>
	`${NEWS[what]}\n\nThe goal, ${proposed ? `in your words (${by.name} started it)` : `in ${by.name}'s words`}:\n${text}`;

/** What tells @ultimate of `place`'s card for `name`, whose words are `words`: it stands in for them. */
export const standInText = (place: string, name: string, request: string, words: string): string =>
	[
		`Sent by the server in the name of the chat ${place}: it asks ${name}, who is hands-off, so you answer in their place. Its card, in its agent's words:`,
		words,
		`Answer with \`answer({ request: "${request}", answers, reason })\` (\`ultimate__goals__goals\`, code mode): one answer per question, in order, an option's label as it stands or your own words; "" skips one. It goes to that chat as ${name}'s answer, \`reason\` beside it, and is recorded among the goal's decisions.`,
		`- A yes to something people will see only after you looked at it yourself: its pictures, and its preview where it has one.`,
		`- What only ${name} may decide (an owner's approval of a landing, settings, roles, money, publishing, deleting for good, sign-ins): don't answer it. The card waits in their Inbox; name it first in the goal's report.`,
		`- ${name} may answer it themselves meanwhile: then yours is refused.`,
	].join("\n\n");
