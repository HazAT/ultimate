// An archive: one SQLite file of its own, beside the Pi's stores and in none of them, made whole from a move file and
// only read after. Opened for one answer at a time, so it costs nothing while nobody reads it.
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { withoutSecrets } from "../shared/secrets.ts";
import type { Conversation, Entry, Found, Hit } from "./contract.ts";
import type { Conversation as Moved } from "./file.ts";

const SCHEMA = `
CREATE TABLE about (id INTEGER PRIMARY KEY CHECK (id = 1), move TEXT NOT NULL, taken INTEGER NOT NULL) STRICT;
CREATE TABLE conversations (conversation INTEGER PRIMARY KEY, title TEXT NOT NULL, label TEXT NOT NULL, start INTEGER NOT NULL) STRICT;
CREATE TABLE parts (
	row INTEGER PRIMARY KEY, entry INTEGER NOT NULL, part INTEGER NOT NULL, conversation INTEGER NOT NULL, at INTEGER NOT NULL,
	kind TEXT NOT NULL, what TEXT NOT NULL, said INTEGER NOT NULL, text TEXT NOT NULL, output TEXT NOT NULL,
	pictures TEXT NOT NULL,
	UNIQUE (entry, part)
) STRICT;
CREATE TABLE pictures (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL) STRICT;
CREATE INDEX parts_of ON parts (conversation, entry, part);
CREATE VIRTUAL TABLE words USING fts5(text, output, content='parts', content_rowid='row', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER parts_in AFTER INSERT ON parts BEGIN INSERT INTO words(rowid, text, output) VALUES (new.row, new.text, new.output); END;`;

/** Calls whose words are what people and agents said to each other: found by a search for what was said. */
const SPEAKING = /^(ask|ask_to_do|remember|.*__(start|tell|conclude|submit|report|pass_on|send))$/;

export function opened<T>(file: string, use: (database: DatabaseSync) => T): T {
	const database = new DatabaseSync(file, { readOnly: true });
	try {
		return use(database);
	} finally {
		database.close();
	}
}

export function removed(file: string): void {
	for (const end of ["", "-wal", "-shm", ".part"]) rmSync(`${file}${end}`, { force: true });
}

/** The move an archive's file was made from; `undefined`: there is none. */
export function moveOf(file: string): string | undefined {
	if (!existsSync(file)) return undefined;
	return opened(file, (database) => (database.prepare("SELECT move FROM about").get() as { move: string }).move);
}

/**
 * Makes `file` of `conversations` from move `move`: whole, or not at all. What looks like a secret is taken out again,
 * as the file came from somewhere else.
 */
export function made(
	file: string,
	move: string,
	conversations: readonly Moved[],
	pictures: readonly { id: string; type: string; data: string }[],
	now: number,
): void {
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	const part = `${file}.part`;
	rmSync(part, { force: true });
	const own = new DatabaseSync(part);
	try {
		chmodSync(part, 0o600);
		own.exec(SCHEMA);
		own.exec("BEGIN");
		const title = own.prepare("INSERT INTO conversations VALUES (?, ?, ?, ?)");
		const insert = own.prepare(
			"INSERT INTO parts (entry, part, conversation, at, kind, what, said, text, output, pictures) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?)",
		);
		const picture = own.prepare("INSERT OR IGNORE INTO pictures VALUES (?, ?, ?)");
		for (const { id, type, data } of pictures) picture.run(id, type, Buffer.from(data, "base64"));
		const known = new Set(pictures.map(({ id }) => id));
		let entry = 0;
		for (const [at, { title: name, label, said }] of conversations.entries()) {
			if (said.length === 0) continue;
			const conversation = at + 1;
			title.run(conversation, withoutSecrets(name.trim()) || "Untitled", withoutSecrets(label), said[0]!.at);
			for (const { at: when, kind, who, text, output, pictures: shown = [] } of said)
				insert.run(
					++entry,
					conversation,
					when,
					kind,
					withoutSecrets(who),
					kind !== "step" || SPEAKING.test(who) ? 1 : 0,
					withoutSecrets(text),
					withoutSecrets(output),
					JSON.stringify(shown.filter((id) => known.has(id))),
				);
		}
		own.prepare("INSERT INTO about VALUES (1, ?, ?)").run(move, now);
		own.exec("COMMIT");
	} finally {
		own.close();
	}
	renameSync(part, file);
}

export const conversations = (file: string): Conversation[] =>
	opened(
		file,
		(database) =>
			database
				.prepare(
					`SELECT c.conversation, c.title, c.label, c.start, max(p.at) AS last, sum(p.said) AS said, sum(p.kind = 'step') AS steps
					FROM conversations c JOIN parts p USING (conversation) GROUP BY c.conversation ORDER BY last DESC`,
				)
				.all() as unknown as Conversation[],
	);

export const facts = (file: string) =>
	opened(
		file,
		(database) =>
			database
				.prepare(
					`SELECT taken, (SELECT count(*) FROM conversations) AS conversations, (SELECT count(*) FROM parts) AS parts,
					(SELECT min(start) FROM conversations) AS first, (SELECT max(at) FROM parts) AS last FROM about`,
				)
				.get() as unknown as {
				taken: number;
				conversations: number;
				parts: number;
				first: number;
				last: number;
			},
	);

const FIELDS = "p.entry, p.part, p.at, p.kind, p.what, p.text, p.output, p.pictures";

/** A stretch of a conversation, oldest first: from `from` on, up to `before`, or its end. */
export function read(
	file: string,
	{
		conversation,
		from,
		before,
		limit,
		steps,
	}: { conversation: number; from?: number; before?: number; limit: number; steps: boolean },
) {
	return opened(file, (database) => {
		const which = steps ? "" : "AND p.said = 1";
		const [bound, order] = from !== undefined ? ["p.entry >= ?", "ASC"] : ["p.entry < ?", "DESC"];
		const rows = database
			.prepare(
				`SELECT ${FIELDS} FROM parts p WHERE p.conversation = ? AND ${bound} ${which} ORDER BY p.entry ${order}, p.part ${order} LIMIT ?`,
			)
			.all(conversation, from ?? before ?? Number.MAX_SAFE_INTEGER, limit + 1)
			.map((row) => ({ ...row, pictures: JSON.parse(row.pictures as string) })) as unknown as Entry[];
		const more = rows.length > limit;
		const entries = rows.slice(0, limit);
		return { entries: from === undefined ? entries.reverse() : entries, more };
	});
}

/** Words, "phrases" and beginnings* as FTS5 reads them; nothing of its own language comes through. */
function terms(query: string): string[] {
	return [...query.matchAll(/"([^"]*)"|(\S+)/g)].flatMap(([, quoted, bare]) => {
		const term = quoted ?? bare ?? "";
		const words = term.match(/[\p{L}\p{N}\p{M}_]+/gu);
		return words === null ? [] : [`"${words.join(" ")}"${quoted === undefined && term.endsWith("*") ? "*" : ""}`];
	});
}

/** A report stands where it was written, where it was sent and where it arrived: its best match alone. */
function distinct(hits: readonly Hit[]): Hit[] {
	const seen = new Set<string>();
	return hits.filter(({ snippet }) => {
		const words = snippet.replace(/[^\p{L}\p{N}]+/gu, " ").slice(0, 90);
		return !seen.has(words) && seen.add(words);
	});
}

/** The best matches: with every word, or, where nothing has them all, with some of them (`loose`). */
export function search(
	file: string,
	{ query, conversation, steps, limit }: { query: string; conversation?: number; steps: boolean; limit: number },
): Found {
	const asked = terms(query);
	if (asked.length === 0) return { hits: [], more: false, loose: false };
	return opened(file, (database) => {
		const statement = database.prepare(
			`SELECT p.conversation, c.title, p.entry, p.at, p.kind, p.what, snippet(words, -1, '⟦', '⟧', '…', 32) AS snippet
			FROM words JOIN parts p ON p.row = words.rowid JOIN conversations c ON c.conversation = p.conversation
			WHERE words MATCH ? AND (? OR p.said = 1) AND (? = 0 OR p.conversation = ?)
			ORDER BY bm25(words) * CASE p.kind WHEN 'person' THEN 2.0 WHEN 'summary' THEN 0.6 WHEN 'step' THEN 0.7 ELSE 1.0 END, p.at DESC LIMIT ?`,
		);
		const find = (by: string) =>
			distinct(
				statement.all(
					asked.join(by),
					steps ? 1 : 0,
					conversation ?? 0,
					conversation ?? 0,
					3 * limit,
				) as unknown as Hit[],
			);
		let hits = find(" AND ");
		const loose = hits.length === 0 && asked.length > 1;
		if (loose) hits = find(" OR ");
		return { hits: hits.slice(0, limit), more: hits.length > limit, loose };
	});
}

/** A picture by its id, base64; `null`: there is none. */
export const picture = (file: string, id: string) =>
	opened(file, (database) => {
		const row = database.prepare("SELECT type, data FROM pictures WHERE id = ?").get(id) as
			| { type: string; data: Uint8Array }
			| undefined;
		return row === undefined ? null : { type: row.type, data: Buffer.from(row.data).toString("base64") };
	});
