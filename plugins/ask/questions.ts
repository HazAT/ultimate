// What an agent may ask and what people may answer. Data only, for any host.
import {
	arr,
	bool,
	described,
	int,
	invalid,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { MENTIONS_MAX } from "@earendil-works/pi-roam/v1/mentions";
import { fits, Mentions } from "./said.ts";

const Option = obj({
	label: described(str({ min: 1, max: 300 }), "A few words; the reasoning goes in detail."),
	key: opt(described(str({ pattern: "^[a-z]$" }), 'Its letter, "a".')),
	detail: opt(str({ max: 2_000 })),
	recommended: opt(described(bool(), "Your pick.")),
	preview: opt(described(str({ max: 20_000 }), "Markdown shown beside the option.")),
});

export const Question = obj({
	text: str({ min: 1, max: 4_000 }),
	kind: oneOf("choice", "multi", "confirm", "text", "scale"),
	ref: opt(described(str({ pattern: "^\\d{1,4}$" }), 'Its number, "2".')),
	options: opt(arr(Option, { max: 20 })),
	scale: opt(obj({ min: int(), max: int(), low: opt(str({ max: 100 })), high: opt(str({ max: 100 })) })),
	placeholder: opt(str({ max: 200 })),
});
export type Question = Static<typeof Question>;

const refused = (why: string) => invalid("args", `ask: ${why}`);

/** `questions` as the card shows them; refused where it could not, naming the question. */
export function checkQuestions(questions: readonly Question[]): Question[] {
	const refs = new Set<string>();
	const texts = new Set<string>();
	return questions.map((question, index) => {
		const where = `question ${question.ref ?? index + 1}`;
		const text = question.text.trim();
		if (text === "") throw refused(`${where} has no text`);
		if (texts.has(text)) throw refused(`${where} repeats another question's text`);
		texts.add(text);
		if (question.ref !== undefined) {
			if (refs.has(question.ref)) throw refused(`${where} repeats another question's ref`);
			refs.add(question.ref);
		}
		const kept = { text, kind: question.kind, ...(question.ref === undefined ? {} : { ref: question.ref }) };
		if (question.kind === "choice" || question.kind === "multi") {
			const options = (question.options ?? []).map((option) => ({ ...option, label: option.label.trim() }));
			if (options.length < 2) throw refused(`${where} needs at least two options`);
			if (options.some(({ label }) => label === "")) throw refused(`${where} has an option without a label`);
			if (new Set(options.map(({ label }) => label)).size < options.length)
				throw refused(`${where} repeats an option label`);
			const keys = options.flatMap(({ key }) => key ?? []);
			if (new Set(keys).size < keys.length) throw refused(`${where} repeats an option key`);
			if (options.some(({ label }) => /^(something else|other)[.…]*$/i.test(label)))
				throw refused(`${where}: the card offers "Something else…" itself; leave that option out`);
			return { ...kept, options };
		}
		if (question.kind === "scale") {
			const { scale } = question;
			if (scale === undefined) throw refused(`${where} needs scale { min, max }`);
			if (scale.max <= scale.min || scale.max - scale.min > 9)
				throw refused(`${where}: a scale runs upward over at most 10 steps`);
			return { ...kept, scale };
		}
		const { placeholder } = question;
		return question.kind === "text" && placeholder?.trim() ? { ...kept, placeholder: placeholder.trim() } : kept;
	});
}

const Words = str({ min: 1, max: 20_000 });
export const Reply = obj({
	/** By the question's text; one skipped is left out. `mentions`: those in the words typed, the last of `answer`. */
	answers: arr(
		obj({
			question: str(),
			answer: union([Words, arr(Words, { min: 1, max: 21 })]),
			mentions: opt(Mentions),
		}),
		{ max: 50 },
	),
	note: opt(Words),
	noteMentions: opt(Mentions),
});
export type Reply = Static<typeof Reply>;

/** Refuses a `reply` to anything but `questions`, or without a word in it. */
export function checkReply({ answers, note, noteMentions }: Reply, questions: readonly Question[]): void {
	const asked = new Set(questions.map(({ text }) => text));
	if (new Set(answers.map(({ question }) => question)).size < answers.length)
		throw refused("a question answered twice");
	if (answers.some(({ question }) => !asked.has(question))) throw refused("an answer to no question of this card");
	const words = [...answers.flatMap(({ answer }) => answer), ...(note === undefined ? [] : [note])];
	if (words.length === 0 || words.some((each) => each.trim() === "")) throw refused("an empty answer");
	const said = [
		...answers.map(({ answer, mentions }) => ({ text: [answer].flat().at(-1)!, mentions })),
		{ text: note ?? "", mentions: noteMentions },
	];
	if (!said.every(fits)) throw refused("a mention that isn't in its words");
	if (said.reduce((sum, { mentions = [] }) => sum + mentions.length, 0) > MENTIONS_MAX)
		throw refused(`an answer mentions at most ${MENTIONS_MAX} things`);
}

function keysOf({ options = [] }: Question, labels: readonly string[]) {
	const keys = options.flatMap(({ key, label }) => (key !== undefined && labels.includes(label) ? [key] : []));
	return keys.length === labels.length ? keys.join(",") : "";
}

/** `reply` in words, a line for each answer. */
export function replyLines({ answers, note }: Reply, questions: readonly Question[]): string[] {
	const lines = answers.map(({ question, answer }) => {
		const asked = questions.find(({ text }) => text === question)!;
		const labels = [answer].flat();
		const words = labels.join(", ");
		if (asked.ref === undefined) return `${asked.text}: ${words}`;
		const keys = keysOf(asked, labels);
		return keys === "" ? `${asked.ref}: ${words}` : `${asked.ref}${keys}. ${asked.text}: ${words}`;
	});
	if (note !== undefined) lines.push(answers.length > 0 ? `Note: ${note.trim()}` : note.trim());
	return lines;
}
