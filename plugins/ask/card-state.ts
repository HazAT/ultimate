// What is picked and typed on a card, as pure functions. An answer is always in the asker's words: only `YES` and `NO` are
// ours, and the card shows them in the reader's language.
import type { Draft } from "./contract.ts";
import type { Question, Reply } from "./questions.ts";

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

/** What `pick` answers: every label of a multi, else one; empty: nothing. */
export function labelsOf(question: Question, pick: Pick | null | undefined): string[] {
	if (!pick) return [];
	const typed = pick.text?.trim() ?? "";
	if (question.kind === "text" || (question.kind !== "multi" && pick.other)) return typed === "" ? [] : [typed];
	const list = choicesOf(question);
	const labels = pick.chosen.flatMap((at) => (list[at] && !list[at].custom ? [list[at].label] : []));
	return question.kind === "multi" && pick.other && typed !== "" ? [...labels, typed] : labels;
}

export function replyOf(questions: readonly Question[], { picks, note }: Draft): Reply {
	const answers = questions.flatMap((question, at) => {
		const labels = labelsOf(question, picks[at]);
		if (labels.length === 0) return [];
		return [{ question: question.text, answer: question.kind === "multi" ? labels : labels[0]! }];
	});
	return { answers, ...(note.trim() === "" ? {} : { note: note.trim() }) };
}
