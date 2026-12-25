// What somebody typed on a card: their words, and which of them name a file, a person or a thing. A mention stands in the
// words as `@<label>`, as in a message, so whoever knows no mentions still reads all of it. Data only, for any host.
import {
	arr,
	bool,
	int,
	type JsonValue,
	map,
	nul,
	num,
	obj,
	recursive,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { LABEL_MAX, MENTIONS_MAX, MentionTypeName } from "@earendil-works/pi-roam/v1/mentions";
import { askPlugin } from "./plugin.ts";

/** What a mention names, as its type says: checked by that type where it is drawn and where the agent reads it. */
const Subject = recursive<JsonValue>(askPlugin.id("json"), (self) =>
	union([str(), num(), bool(), nul(), arr(self), map(self)]),
);

/** The mentions in some words, in order; each stands at `at`, up to `end`. */
export const Mentions = arr(
	obj({
		type: MentionTypeName,
		subject: Subject,
		label: str({ min: 1, max: LABEL_MAX }),
		at: int({ min: 0 }),
		end: int({ min: 0 }),
	}),
	{ max: MENTIONS_MAX },
);
export type Mention = Static<typeof Mentions>[number];
export type Said = { readonly text: string; readonly mentions?: Mention[] | undefined };

/** `said` without the room around it. */
export function trimmed({ text, mentions = [] }: Said): { text: string; mentions?: Mention[] } {
	const from = text.length - text.trimStart().length;
	// A label may end in a space.
	const to = Math.max(text.trimEnd().length, mentions.at(-1)?.end ?? 0);
	return {
		text: text.slice(from, to),
		...(mentions.length === 0
			? {}
			: { mentions: mentions.map((each) => ({ ...each, at: each.at - from, end: each.end - from })) }),
	};
}

/** Whether every mention of `said` stands where it says. */
export function fits({ text, mentions = [] }: Said): boolean {
	let from = 0;
	return mentions.every(({ label, at, end }) => {
		const stands = at >= from && text.slice(at, end) === `@${label}`;
		from = end;
		return stands;
	});
}

/** The words of `said` and its mentions, in order. */
export function partsOf({ text, mentions = [] }: Said): (string | Mention)[] {
	const parts: (string | Mention)[] = [];
	let from = 0;
	for (const mention of mentions) {
		if (mention.at > from) parts.push(text.slice(from, mention.at));
		parts.push(mention);
		from = mention.end;
	}
	if (from < text.length) parts.push(text.slice(from));
	return parts;
}
