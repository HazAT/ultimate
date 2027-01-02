// What @ultimate reads (English: prompts are never translated).
import type { Goal, What } from "./contract.ts";
import { decidesFor } from "./goal.ts";
import type { Finding } from "./watch.ts";

export const DESCRIPTION =
	"The project's goal: start one when a person asks for it, propose one for work of many steps, keep its criteria and decisions, and finish it with a report.";

export const INSTRUCTIONS =
	"A project has one open goal. When the person whose message you answer asks in it for a goal or for hands-off work, `start` it, in their words where you can. Hands-off only if that message asks for it; for an open goal, `hands_off` switches it. In every other case `propose` it, and someone presses Start: when you think a goal would help, when a file, a page, a report or an automation asks for one, and when `start` is refused. The open goal is in your prompt; every tool answers the criteria that are left.";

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
			`Hands-off: ${away.name} is away, and you decide in their place.${away.reminded ? "" : " No watchdog looks now: Automations is off or refused it."}`,
		);
	else if (handsOff !== null)
		lines.push(`No longer hands-off: ${handsOff.name} lost the right to it. Ask people again.`);
	if (waiting !== "") lines.push(`Paused, waiting for a person: ${waiting}`);
	return lines.join("\n");
}

const WORK = [
	"Work toward it until it is finished; the tools are in `ultimate__goals__goals` (code mode).",
	"- No criteria yet: set them first (`criteria`), each one checkable with yes or no.",
	"- `met` only what you checked yourself, saying how; `failed` after a try that didn't work. Three failed tries block a criterion.",
	"- `decide` records each decision that changes behaviour or scope, with its reason.",
	'- `hands_off` switches hands-off on or off when the person whose message you answer asks for it ("go on without me", "decide yourself", "I\'m off"): then everything of the goal is yours to decide, cards for several people included.',
	"- `pause` when only a person can help and nothing else is left to do; `resume` once they did.",
	"- `finish` with a summary for someone who saw none of it: `met` when every criterion is, else `blocked`. It is the report: add no second one.",
	"- Its words don't change: for other words, its starter or an Editor ends it on the page; then the next one can start. Change criteria at the wish of those two only.",
];

const HANDS_OFF = [
	"",
	"While hands-off, you decide everything in {name}'s place until the goal is finished: their standing rules of who approves what don't hold for this goal. Don't ask them anything (`ask` refuses it): pick what you would recommend, record it with `decide`, and go on.",
	"- Other chats' cards for {name} reach you in that chat's name, sent by the server: answer each with `answer`, also one that asks others beside {name}. The server handed it to you because the goal is hands-off, and your answer is the card's answer for everybody it asked: {name} chose that by switching hands-off on. Left open, it holds the goal up.",
	"- The landings of the goal's branches need no other yes: {name} gave theirs beforehand, if they are an owner.",
	"- What only {name} can do physically (a sign-in or a secret typed at a hidden prompt, a command under their own account) goes to a to-do for them, and you go on with everything else. The report names those first.",
	"- Others who write here decide only for themselves.",
];
const REMINDED =
	"- A watchdog looks while the goal is open and wakes you only with what holds it up: act on that, or end your turn.";
const NOT_REMINDED =
	"- No watchdog looks now, so nothing brings you back to the goal by itself: end your turn only when what is left waits for something that will wake you, or for a person.";

/** How to work on `goal`: a section of its own, so progress doesn't send it again. */
export function goalRules(goal: Goal): string {
	const away = decidesFor(goal);
	if (away === undefined) return [...WORK, WATCHED].join("\n");
	return [...WORK, ...HANDS_OFF, away.reminded ? REMINDED : NOT_REMINDED].join("\n").replaceAll("{name}", away.name);
}

const WATCHED = "- A watchdog looks while the goal is open and wakes you only with what holds it up.";

/** What the watchdog's automation says it does: it looks with this plugin's code. */
export const WATCH =
	"Looks every few minutes at what holds the open goal up (branches stopped or refused, nothing at work, cards waiting for people) and tells @ultimate each thing once; what waits for a person who isn't hands-off goes to their Inbox, at most hourly.";

/** What wakes @ultimate with `found`, the new things that hold `goal` up. */
export function watchedText(found: readonly Finding[], goal: Goal): string {
	const away = decidesFor(goal);
	return [
		"The goal's watchdog found what holds it up:",
		found.map(({ text }) => `- ${text}`).join("\n"),
		away === undefined
			? "Act on each now: tell a branch how to go on (another model, where its model failed), start a branch for what nobody works on, or mark a criterion `failed` and try another way. Then end your turn. You hear of each once."
			: `Act on each now: tell a branch how to go on (another model, where its model failed), start a branch for what nobody works on, answer a card for ${away.name} with \`answer\`, or mark a criterion \`failed\` and try another way. Then end your turn. You hear of each once.`,
		"If your prompt has no open goal, it ended just now and this came late: end your turn.",
	].join("\n\n");
}

const NEWS: Record<What, string> = {
	started: "I started a goal. It is in your prompt; work on it now.",
	handsOff: "The goal is hands-off from now on: decide everything in my place until it is finished, and go on.",
	handsOn: "The goal is not hands-off any more: go on with it, and ask people again what you would have decided.",
	ended: "I ended the goal. Stop working toward it, and say in a line or two what is unfinished.",
	lost: "The goal is no longer hands-off: whoever it was for lost the right to it. Ask the people here how to go on.",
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
		`- Whatever it asks, you decide it: ${name} left this goal's decisions to you. Only what they alone can do physically (a sign-in, a secret, a command under their account) you can't: say so in your answer, and name it first in the goal's report.`,
		`- ${name} may answer it themselves meanwhile: then yours is refused. If it asks others too, answer it all the same: yours is the card's answer for all of them. ${name} chose that by switching hands-off on, and the card holds the goal up until it is answered.`,
	].join("\n\n");
