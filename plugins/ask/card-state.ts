// What is picked and typed on a card, as pure functions. An answer is always in the asker's words: only `YES` and `NO` are
// ours, and the card shows them in the reader's language.
import type { Draft } from "./contract.ts";
import type { Question, Reply } from "./questions.ts";
import { type Said, trimmed } from "./said.ts";

export type Pick = NonNullable<Draft["picks"][number]>;
export type Choice = {
	readonly label: string;
	readonly key?: string | undefined;
	readonly detail?: string | undefined;
	readonly recommended?: boolean | undefined;
	readonly preview?: string | undefined;
	/** "Something else…". */
	readonly custom?: true;
};

export const YES = "Yes";
export const NO = "No";
const CUSTOM: Choice = { label: "Something else…", custom: true };
const NONE: Pick = { chosen: [] };

export function choicesOf({ kind, options = [], scale }: Question): readonly Choice[] {
	if (kind === "text") return [];
	if (kind === "scale") {
		const { min, max } = scale ?? { min: 1, max: 5 };
		return Array.from({ length: max - min + 1 }, (_, at) => ({ label: String(min + at) }));
	}
	const offered =
		kind === "confirm"
			? [
					{ label: YES, key: "y" },
					{ label: NO, key: "n" },
				]
			: options;
	return [...offered, CUSTOM];
}

export const numberOf = ({ ref }: Question, index: number) => ref ?? String(index + 1);

/** The key that chooses option `index`, as its mark shows it. */
export function keyOf(question: Question, index: number): string | undefined {
	const list = choicesOf(question);
	const choice = list[index];
	if (choice?.key !== undefined) return choice.key;
	if (choice?.custom && !list.some(({ key }) => key === "o")) return "o";
	return choice !== undefined && index < 9 ? String(index + 1) : undefined;
}

/** The option that `key` chooses; `undefined`: none. */
export function choiceForKey(question: Question, key: string): number | undefined {
	const list = choicesOf(question);
	const found = /^[1-9]$/.test(key)
		? Number(key) - 1
		: [
				list.findIndex((choice) => choice.key === key),
				key === "o" ? list.findIndex(({ custom }) => custom) : -1,
			].find((at) => at >= 0);
	return found !== undefined && found < list.length ? found : undefined;
}

/** The card as it opens: what its reader left there, else the asker's picks, at the first question without one. */
export function cardOf(questions: readonly Question[], stored: Draft | null | undefined): Draft {
	if (stored) return stored;
	const picks = questions.map((question) => {
		const chosen = choicesOf(question).flatMap(({ recommended }, at) => (recommended ? [at] : []));
		if (chosen.length === 0) return null;
		return { chosen: question.kind === "multi" ? chosen : chosen.slice(0, 1) };
	});
	return { picks, note: "", current: Math.max(0, picks.indexOf(null)) };
}

export const withPick = (draft: Draft, index: number, edit: (pick: Pick) => Pick): Draft => ({
	...draft,
	picks: draft.picks.map((pick, at) => (at === index ? edit(pick ?? NONE) : pick)),
});

/** `pick` once option `at` is pressed; `on` where the control says what it became. */
export function pressed(question: Question, pick: Pick, at: number): Pick {
	const custom = choicesOf(question)[at]?.custom === true;
	if (question.kind !== "multi") return { ...pick, chosen: custom ? [] : [at], other: custom };
	if (custom) return { ...pick, other: !pick.other };
	const chosen = pick.chosen.includes(at) ? pick.chosen.filter((each) => each !== at) : [...pick.chosen, at];
	return { ...pick, chosen: chosen.sort((a, b) => a - b) };
}

const typedOf = ({ text = "", mentions }: Pick) => trimmed({ text, mentions });

/** What `pick` answers: every label of a multi, else one; empty: nothing. */
export function labelsOf(question: Question, pick: Pick | null | undefined): string[] {
	if (!pick) return [];
	const typed = typedOf(pick).text;
	if (question.kind === "text" || (question.kind !== "multi" && pick.other)) return typed === "" ? [] : [typed];
	const list = choicesOf(question);
	const labels = pick.chosen.flatMap((at) => (list[at] && !list[at].custom ? [list[at].label] : []));
	return question.kind === "multi" && pick.other && typed !== "" ? [...labels, typed] : labels;
}

/** `draft` with the words that each field of the page holds now; `said`: `undefined` for a field it doesn't know. */
export const withTyped = (draft: Draft, said: (field: string) => Said | undefined): Draft => {
	const note = said("note");
	return {
		...draft,
		...(note && { note: note.text, noteMentions: note.mentions }),
		picks: draft.picks.map((pick, at) => (pick === null ? null : { ...pick, ...said(String(at)) })),
	};
};

/** Whether its answer has words typed. */
const types = ({ kind }: Question, pick: Pick | null | undefined) => kind === "text" || pick?.other === true;

/** The names of the fields whose words `draft` answers with. */
export const fieldsIn = (questions: readonly Question[], { picks }: Draft): string[] => [
	"note",
	...questions.flatMap((question, at) => (types(question, picks[at]) ? [String(at)] : [])),
];

export function replyOf(questions: readonly Question[], { picks, note, noteMentions }: Draft): Reply {
	const answers = questions.flatMap((question, at) => {
		const labels = labelsOf(question, picks[at]);
		if (labels.length === 0) return [];
		const pick = picks[at];
		const typed = pick && types(question, pick) ? typedOf(pick) : undefined;
		const mentions = typed?.text === "" ? undefined : typed?.mentions;
		return [
			{
				question: question.text,
				answer: question.kind === "multi" ? labels : labels[0]!,
				...(mentions === undefined ? {} : { mentions }),
			},
		];
	});
	const said = trimmed({ text: note, mentions: noteMentions });
	return {
		answers,
		...(said.text === "" ? {} : { note: said.text }),
		...(said.mentions === undefined ? {} : { noteMentions: said.mentions }),
	};
}
