// What was said and done in an old Ultimate project, from the app's records: whole what people and agents said, short what
// tools did, without what looks like a secret.
import { DatabaseSync } from "node:sqlite";
import { documents } from "./old-store.ts";

const PATTERNS: readonly RegExp[] = [
	/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
	/\bsk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{20,}/g,
	/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g,
	/\bgithub_pat_[A-Za-z0-9_]{40,}/g,
	/\btskey-[a-z]+-[A-Za-z0-9-]{16,}/g,
	/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
	/\bAIza[A-Za-z0-9_-]{35}/g,
	/\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g,
	/\bnpm_[A-Za-z0-9]{36}\b/g,
	/\beyJ[A-Za-z0-9_-]{10,1000}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];
/** Behind what says that a secret follows: a sign-in link's #, a user's name in an address. The words before it stay. */
const BEHIND: readonly RegExp[] = [
	/(\/sign-in[^\s"'<>#]{0,200}#)[A-Za-z0-9_.-]{16,}/g,
	/(:\/\/[^\s/:@"'<>]{1,100}:)[^\s/@"'<>]{6,200}(?=@)/g,
];
/** A long value right behind a name or a header that says what it is. */
const NAMED =
	/((?:\b[A-Za-z_]*(?:api_?key|secret|password|passwd|token)["']?\s*[=:]\s*["']?)|\b[Bb]earer\s+)([A-Za-z0-9+/_.~-]{20,}={0,2})/gi;
/** Letters and digits both: a name in code (`token: sessionTokenOfTheOwner`) rarely has them. */
const looksRandom = (value: string) => /\d/.test(value) && /[A-Za-z]/.test(value);

const REMOVED = "[removed: looked like a secret]";

export function withoutSecrets(text: string): string {
	let clean = text;
	for (const pattern of PATTERNS) clean = clean.replace(pattern, REMOVED);
	for (const pattern of BEHIND) clean = clean.replace(pattern, `$1${REMOVED}`);
	return clean.replace(NAMED, (all, head: string, value: string) => (looksRandom(value) ? head + REMOVED : all));
}

/** `person` and `agent` spoke in the conversation, a `message` came from another one, a `note` from the app; a `step` is a tool's call. */
type Kind = "person" | "agent" | "message" | "note" | "summary" | "step";
export type Piece = {
	readonly conversation: number;
	readonly entry: number;
	readonly at: number;
	readonly kind: Kind;
	/** The tool of a step, the app's word for a note, whom a message is from. */
	readonly what: string;
	readonly text: string;
	/** What the tool answered. */
	output: string;
};

type Block = {
	readonly type: string;
	readonly text?: string;
	readonly id?: string;
	readonly name?: string;
	readonly arguments?: unknown;
};
type Message = {
	readonly role: string;
	readonly content?: string | readonly Block[];
	readonly timestamp?: number;
	readonly toolCallId?: string;
	readonly toolName?: string;
};
type Entry = {
	readonly kind: string;
	readonly model?: readonly Message[];
	readonly data?: { readonly from?: unknown; readonly via?: unknown };
};

/** Told to an agent again and again, or its own set-up: nothing that was said. */
const LEFT_OUT = new Set([
	"pi.system",
	"pi.reset",
	"prompt.build",
	"conversations.identity",
	"recall.memories",
	"todos.note",
	"board.open",
	"event.keep-warm.ping",
]);
/** Their calls are words between people and agents: kept whole, and part of what was said. */
const SPEAKING = new Set(["ask", "message", "branch", "remember", "subagent", "workspace", "goal", "compact"]);
export const isSaid = ({ kind, what }: Piece) => kind !== "step" || SPEAKING.has(what);

const shortened = (text: string, head: number, tail: number) =>
	text.length <= head + tail + 80
		? text
		: `${text.slice(0, head)}\n[… ${text.length - head - tail} characters left out …]\n${tail === 0 ? "" : text.slice(-tail)}`;

const wordsOf = (content: Message["content"]) =>
	typeof content === "string"
		? content
		: (content ?? [])
				.map(({ type, text = "" }) => (type === "text" ? text : type === "image" ? "[picture]" : ""))
				.filter((each) => each !== "")
				.join("\n");

/** A call's arguments as lines, a name before each value; one alone stands without it. */
function argumentsOf(args: unknown): string {
	const lines = (value: unknown, name: string): string[] => {
		if (Array.isArray(value)) return value.flatMap((each) => lines(each, name));
		if (typeof value === "object" && value !== null)
			return Object.entries(value).flatMap(([key, each]) => lines(each, key));
		return [name === "" ? String(value ?? "") : `${name}: ${value}`];
	};
	const only = typeof args === "object" && args !== null ? Object.values(args) : [args];
	return only.length === 1 && typeof only[0] !== "object" ? String(only[0] ?? "") : lines(args, "").join("\n");
}

/** Who spoke in an entry a model read as a user's. */
function speaker({ kind, data }: Entry): readonly [Kind, string] {
	// The app wrote data of its own only where a person sent it: without, an agent or a program may have.
	if (kind === "pi.user") return data ? ["person", ""] : ["message", "somebody, a person or an agent"];
	if (kind === "pi.compaction") return ["summary", ""];
	if (kind !== "board.message") return ["note", kind];
	// An answer @ultimate gave in the person's place is not the person's word.
	if (data?.from === "user")
		return data.via === undefined ? ["person", ""] : ["message", "@ultimate, in the person's place"];
	return ["message", data?.from === "remote" ? "another project" : `#${data?.from}`];
}

/** All of the store, or one conversation, oldest first. */
export function pieces(database: DatabaseSync, only?: number): Piece[] {
	const found: Piece[] = [];
	const calls = new Map<string, Piece>();
	const which = only === undefined ? "" : "WHERE conversation_id = ?";
	const rows = database
		.prepare(`SELECT id, conversation_id AS conversation, record FROM entries ${which} ORDER BY id`)
		.iterate(...(only === undefined ? [] : [only])) as Iterable<{ id: number; conversation: number; record: string }>;
	for (const { id: entry, conversation, record } of rows) {
		const said = JSON.parse(record) as Entry;
		if (LEFT_OUT.has(said.kind)) continue;
		const add = (at: number, kind: Kind, what: string, words: string) => {
			const piece = { conversation, entry, at, kind, what, text: withoutSecrets(words.trim()), output: "" };
			if (piece.text !== "" || kind === "step") found.push(piece);
			return piece;
		};
		for (const { role, content, timestamp: at = 0, toolCallId, toolName = "" } of said.model ?? []) {
			if (role === "assistant") {
				const blocks: readonly Block[] =
					typeof content === "string" ? [{ type: "text", text: content }] : (content ?? []);
				for (const { type, text = "", id, name = "", arguments: args } of blocks)
					if (type === "text") add(at, "agent", "", text);
					else if (type === "toolCall") {
						const words = withoutSecrets(argumentsOf(args));
						calls.set(
							`${conversation} ${id}`,
							add(at, "step", name, SPEAKING.has(name) ? words : shortened(words, 3_000, 0)),
						);
					}
			} else if (role === "toolResult") {
				const call = calls.get(`${conversation} ${toolCallId}`);
				const words = withoutSecrets(wordsOf(content));
				if (call) call.output = SPEAKING.has(toolName) ? words : shortened(words, 1_500, 700);
			} else if (role === "user") add(at, ...speaker(said), wordsOf(content));
		}
	}
	return found;
}

type Conversation = {
	readonly id: number;
	readonly title: string;
	readonly label: string;
	readonly helper: boolean;
};

export function conversations(database: DatabaseSync): Map<number, Conversation> {
	const names = documents<{ title?: string; label?: string }>(database, "ultimate.metadata");
	const rows = database.prepare("SELECT id, owner_task_id IS NOT NULL AS helper FROM conversations").all();
	return new Map(
		(rows as { id: number; helper: number }[]).map(({ id, helper }) => {
			const { title, label = "" } = names.get(id) ?? {};
			return [id, { id, title: title?.trim() || "Untitled", label, helper: helper === 1 }];
		}),
	);
}

/** Words, "phrases" and beginnings* as FTS5 reads them; nothing of its own language comes through. */
function terms(query: string): string[] {
	return [...query.matchAll(/"([^"]*)"|(\S+)/g)].flatMap(([, quoted, bare]) => {
		const term = quoted ?? bare ?? "";
		const words = term.match(/[\p{L}\p{N}\p{M}_]+/gu);
		return words === null ? [] : [`"${words.join(" ")}"${quoted === undefined && term.endsWith("*") ? "*" : ""}`];
	});
}

type Hit = { readonly piece: Piece; readonly snippet: string };

/** The best matches: with every word, or, where nothing has them all, with some of them (`loose`). */
export function search(
	all: readonly Piece[],
	query: string,
	limit: number,
): { readonly hits: Hit[]; readonly loose: boolean } {
	const asked = terms(query);
	if (asked.length === 0) return { hits: [], loose: false };
	const index = new DatabaseSync(":memory:");
	index.exec(
		"CREATE VIRTUAL TABLE words USING fts5(text, output, kind UNINDEXED, tokenize = 'unicode61 remove_diacritics 2'); BEGIN",
	);
	const insert = index.prepare("INSERT INTO words (rowid, text, output, kind) VALUES (?, ?, ?, ?)");
	for (const [row, { text, output, kind }] of all.entries()) insert.run(row, text, output, kind);
	const statement = index.prepare(
		`SELECT rowid AS row, snippet(words, -1, '⟦', '⟧', '…', 32) AS snippet FROM words WHERE words MATCH ?
		ORDER BY bm25(words) * CASE kind WHEN 'person' THEN 2.0 WHEN 'summary' THEN 0.6 WHEN 'step' THEN 0.7 ELSE 1.0 END, rowid DESC LIMIT ?`,
	);
	const find = (by: string) => {
		// A report stands where it was written, where it was sent and where it arrived: its best match alone.
		const seen = new Set<string>();
		return (statement.all(asked.join(by), 3 * limit) as { row: number; snippet: string }[])
			.filter(({ snippet }) => {
				const words = snippet.replace(/[^\p{L}\p{N}]+/gu, " ").slice(0, 90);
				return !seen.has(words) && seen.add(words);
			})
			.slice(0, limit)
			.map(({ row, snippet }) => ({ piece: all[row]!, snippet }));
	};
	const hits = find(" AND ");
	return hits.length > 0 || asked.length === 1 ? { hits, loose: false } : { hits: find(" OR "), loose: true };
}
