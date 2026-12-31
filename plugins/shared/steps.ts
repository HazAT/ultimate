// A conversation as an agent reads it: what people and agents said, and each tool call with its arguments and result,
// cut and without what looks like a secret. For a live conversation (`ultimate.crew`) and for the copy of a finished
// branch's chat kept at its archiving (`ultimate.branches`).
import { arr, bool, EpochMs, epochOf, int, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { type InputAuthor, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { type ChatData, ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { withoutSecrets } from "./secrets.ts";
import { REPLY } from "./settled.ts";

/** One thing said, or one tool call (`tool`) with its arguments and what it answered; `failed`: it answered an error. */
export const Step = obj({
	entry: int(),
	at: EpochMs,
	who: str(),
	text: str(),
	tool: opt(str()),
	args: opt(str()),
	result: opt(str()),
	failed: opt(bool()),
});
export type Step = Static<typeof Step>;

/** The steps of a session's conversation other than its main one: a helper's or a thread's, by its key and name. */
export const Steps = obj({ conversation: str(), name: str(), steps: arr(Step) });
export type Steps = Static<typeof Steps>;

/** The most characters of a tool call's arguments, and of its result. */
export const CUT = 2_000;
/** The most characters of one thing said. */
const SAID = 30_000;

/** `text` without what looks like a secret, then cut at `max`: a secret is masked whole before a cut could split it. */
export function masked(text: string, max: number): string {
	const clean = withoutSecrets(text);
	return clean.length <= max ? clean : `${clean.slice(0, max)} [… ${clean.length - max} more characters left out]`;
}

/** How long a name Pi Roam cuts from a session's first message may be: its last word may be a cut secret's start. */
const CUT_NAME = 90;

/**
 * A name without what looks like a secret: also a long word of letters and digits both, and the last word of a name long
 * enough to be cut from a message, where the start of a secret no pattern knows may stand.
 */
export const titleOf = (name: string) => {
	const clean = masked(name, name.length).replace(/[A-Za-z0-9_+/=-]{16,}/g, (word) =>
		/\d/.test(word) && /[A-Za-z]/.test(word) ? "[removed: looked like a secret]" : word,
	);
	return name.length < CUT_NAME ? clean : `${clean.replace(/\s*\S+$/, "")}…`;
};

type Part = { readonly type: string; readonly text?: string };

const wordsOf = (parts: readonly Part[]) =>
	parts
		.map(({ type, text }) => (type === "text" ? text : type === "image" ? "[picture]" : ""))
		.filter((each) => each !== "")
		.join("\n");

/** A call's arguments as lines, a name before each value, so that a name that says "secret" stands right before it. */
function argumentsOf(args: unknown): string {
	const lines = (value: unknown, name: string): string[] => {
		if (Array.isArray(value)) return value.flatMap((each) => lines(each, name));
		if (typeof value === "object" && value !== null)
			return Object.entries(value).flatMap(([key, each]) => lines(each, name === "" ? key : `${name}.${key}`));
		return [name === "" ? String(value ?? "") : `${name}: ${value}`];
	};
	return lines(args, "").join("\n");
}

const whoOf = (author: InputAuthor): string => {
	switch (author.kind) {
		case "person":
			return `${author.name} (person)`;
		case "agent":
			// Pi Roam names it after its session, whose name may be cut from a message.
			return `${titleOf(author.name)} (agent of session ${author.session})`;
		case "subagent":
			return `helper ${author.name} (${author.outcome})`;
		case "conversation":
			return `${author.name} (${author.main ? "the main conversation" : "a conversation of this session"})`;
		case "plugin":
			return `${author.name} (plugin ${author.plugin})`;
	}
};

/** Turns entries, given oldest first, into steps; a call's result joins its call. */
export class StepReader {
	readonly steps: Step[] = [];
	/** Calls whose result hasn't come yet, by their id. */
	readonly #open = new Map<string, Step>();
	#size = 0;
	#at = 0;

	/** How many characters the steps hold. */
	get size(): number {
		return this.#size;
	}

	/** Whether a call read waits for its result. */
	get waits(): boolean {
		return this.#open.size > 0;
	}

	#push(step: Step): Step {
		this.steps.push(step);
		this.#size += step.who.length + step.text.length + (step.args?.length ?? 0) + (step.result?.length ?? 0);
		return step;
	}

	#say(entry: number, who: string, text: string): void {
		if (text.trim() !== "") this.#push({ entry, at: epochOf(this.#at), who, text: masked(text.trim(), SAID) });
	}

	add(entry: EntryRecord): void {
		const { id, kind, model } = entry;
		this.#at = model?.[0]?.timestamp ?? this.#at;
		if (kind === ChatEntry.kind) {
			const { author, said, sentAt } = entry.data as ChatData;
			this.#at = sentAt;
			this.#say(id, masked(`${author.name}, to the people there`, CUT), said);
			return;
		}
		if (kind === REPLY) {
			const { answer, status } = entry.data as { answer?: { text: string }; status: string };
			this.#say(id, "answer to its question", answer?.text ?? status);
			return;
		}
		const author = inputAuthor(entry);
		for (const message of model ?? []) {
			if (message.role === "user") {
				const content =
					typeof message.content === "string" ? message.content : wordsOf(saidParts(message.content, entry));
				this.#say(id, author === undefined ? "input" : masked(whoOf(author), CUT), content);
			} else if (message.role === "assistant") {
				this.#say(id, "agent", wordsOf(message.content));
				for (const part of message.content)
					if (part.type === "toolCall") {
						const step = this.#push({
							entry: id,
							at: epochOf(this.#at),
							who: "agent",
							text: "",
							tool: part.name,
							args: masked(argumentsOf(part.arguments), CUT),
						});
						this.#open.set(part.id, step);
					}
			} else if (message.role === "toolResult") {
				const result = masked(wordsOf(message.content), CUT);
				const step = this.#open.get(message.toolCallId);
				this.#open.delete(message.toolCallId);
				// Its call came before what is read here.
				const into =
					step ?? this.#push({ entry: id, at: epochOf(this.#at), who: "agent", text: "", tool: message.toolName });
				into.result = result;
				this.#size += result.length;
				if (message.isError) into.failed = true;
			}
		}
	}
}

/** Steps oldest first, from those after entry `after`, as many as fill about `size` characters; `next`: more after that one. */
export function pageOf(all: readonly Step[], after: number, size: number): { steps: Step[]; next?: number } {
	const steps: Step[] = [];
	let filled = 0;
	for (const step of all) {
		if (step.entry <= after) continue;
		const last = steps.at(-1);
		// One entry's steps stay together.
		if (filled > size && last !== undefined && last.entry !== step.entry) return { steps, next: last.entry };
		steps.push(step);
		filled += step.text.length + (step.args?.length ?? 0) + (step.result?.length ?? 0);
	}
	return { steps };
}
