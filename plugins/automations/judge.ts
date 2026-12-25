// What a cheap model says of the news: what it is given, and its answer read. Without a usable answer the news counts.
import type { News } from "./contract.ts";

/** The characters a function sends at most (`../functions/ask.ts`), with room to spare. */
const ROOM = 3_800;
/** A piece of news with less room for its words than this can't be judged. */
const LEAST = 60;

export type Verdict = { readonly outcome: "noise" | "update" | "relevant" | "passed"; readonly line: string };

/** `news` for the model, each cut so that all of them fit; `undefined`: they don't. */
export function toJudge(news: readonly News[]): string | undefined {
	// No sign in it can end what stands around it.
	const written = (most: number) =>
		JSON.stringify(
			news.map(({ title, text, asks }) => ({
				title: short(title, most),
				...(text === "" ? {} : { text: short(text, most) }),
				...(asks ? { namesUs: true } : {}),
			})),
		).replaceAll("<", "\\u003c");
	for (let most = ROOM; most >= LEAST; most = Math.floor(most * 0.8)) {
		const all = written(most);
		if (all.length <= ROOM) return all;
	}
	return undefined;
}

const short = (text: string, most: number) =>
	text.length <= most ? text : `${text.slice(0, most).toWellFormed()} [cut]`;

const OUTCOMES = { nothing: "noise", update: "update", relevant: "relevant" } as const;

export function verdictIn(said: string): Verdict {
	// Marks around the word are let pass, nothing else: "nothing to lose: …" is no verdict.
	const [, word, line] = /^["'`*]*(nothing|update|relevant)["'`*]*\s*:["'`*]*\s*([\s\S]*)$/i.exec(said.trim()) ?? [];
	const outcome = OUTCOMES[word?.toLowerCase() as keyof typeof OUTCOMES];
	if (outcome === undefined) return { outcome: "passed", line: "The model gave no answer of the kind asked for." };
	// Two verdicts are none.
	if (/^\W*(?:nothing|update|relevant)\W*:/im.test(line ?? ""))
		return { outcome: "passed", line: "The model gave more than one answer." };
	// Where nobody is woken, the reason is all people see.
	if (!/[\p{L}\p{N}]/u.test(line ?? "") && outcome !== "relevant")
		return { outcome: "passed", line: "The model gave no reason." };
	return { outcome, line: line!.replace(/\s+/g, " ").trim().slice(0, 500) };
}
