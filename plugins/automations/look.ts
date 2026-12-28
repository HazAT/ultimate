// One look: the automation's script, run by the server's own Node in a folder and a memory limit of its own, and what it
// answered. It gets `{ seen }` as JSON on its stdin, `null` the first time, and prints `{ seen, news }`, with `over` once
// what it watches is over, or `{ signedOut }`. What it prints and what it says of its failure may be an outsider's words.
import { mkdir, open, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { endLeftover, runCommand } from "../shared/command.ts";
import type { News } from "./contract.ts";

/** How long a script may take, in ms. */
export const LIMIT = 2 * 60_000;
const MEMORY = 2 ** 30;
/** The most it may print, and keep as what it has seen, in bytes and characters. */
const PRINTED = 1_000_000;
const SEEN = 100_000;
/** The most news of one look, and the characters of each. */
const NEWS = 20;
const TITLE = 300;
const TEXT = 2_000;
const URL_LENGTH = 2_000;
/** Of a failure's words, from the end, where a program says why. */
const WHY = 600;

export type Looked =
	| {
			readonly ok: true;
			readonly seen: string;
			readonly news: News[];
			readonly more: number;
			/** Why what it watches is over; empty: it isn't. */
			readonly over: string;
			/** What a plugin's own look did; empty for a script. */
			readonly line: string;
	  }
	| { readonly ok: false; readonly why: string; readonly signedOut: boolean };

/** Runs `script` in `folder`, which is this look's alone and gone afterwards. Rejects only when `signal` stops it. */
export async function runScript(script: string, seen: string, folder: string, signal: AbortSignal): Promise<Looked> {
	const pidFile = `${folder}.pid`;
	// What a crash left.
	await endLeftover(pidFile);
	await rm(folder, { recursive: true, force: true });
	try {
		await mkdir(folder, { recursive: true, mode: 0o700 });
		await writeFile(join(folder, "look.mjs"), script);
		await writeFile(join(folder, "in.json"), `{"seen":${seen === "" ? "null" : seen}}`);
		// `head` ends a script that prints without end.
		const command = `set -o pipefail; ${quoted(process.execPath)} look.mjs <in.json | head -c ${PRINTED + 1} >out.json`;
		const ran = await runCommand(command, { cwd: folder, pidFile, signal, limits: { total: LIMIT }, memory: MEMORY });
		const said = await printed(join(folder, "out.json"));
		if (said.length > PRINTED) return failed(`it printed more than ${PRINTED / 1_000_000} MB`);
		if (!ran.ok) return failed(whyIn(ran.reason, ran.output.replaceAll(folder, ".")));
		return answerIn(said.toString("utf8"));
	} catch (error) {
		signal.throwIfAborted();
		return failed(`it could not run: ${error instanceof Error ? error.message : String(error)}`);
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}

const failed = (why: string): Looked => ({ ok: false, why, signedOut: false });
const quoted = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;

/** Why it failed: a thrown error's own words without Node's stack, else how it ended and the last it printed. */
function whyIn(ended: string, said: string): string {
	const thrown = /^\[?(?:Error: |(?=\w*Error\b|\w+ \[\w*Error\]))(.*(?:\n(?!\s+at ).+)*)/m.exec(said)?.[1];
	if (thrown && !ended.startsWith("stopped")) return cut(thrown, WHY);
	return [ended, said.slice(-WHY).trim()].filter(Boolean).join(": ");
}

/** At most one byte more than allowed, also where the script wrote the file itself; nothing where there is none. */
async function printed(path: string): Promise<Buffer> {
	const file = await open(path, "r").catch((error: NodeJS.ErrnoException) => {
		// It never began, or took the file away: how it ended says more.
		if (error.code === "ENOENT") return undefined;
		throw error;
	});
	if (file === undefined) return Buffer.alloc(0);
	try {
		const { buffer, bytesRead } = await file.read(Buffer.alloc(PRINTED + 1), 0, PRINTED + 1, 0);
		return buffer.subarray(0, bytesRead);
	} finally {
		await file.close();
	}
}

/** What a script printed, as far as it has the right form; any other is a failure, so that nothing is taken for seen. */
export function answerIn(said: string): Looked {
	let answer: unknown;
	try {
		answer = JSON.parse(said);
	} catch {
		return failed(said.trim() === "" ? "it printed nothing" : `it printed no JSON: ${said.trim().slice(0, 200)}`);
	}
	if (isObject(answer) && typeof answer.signedOut === "string")
		return { ok: false, why: cut(answer.signedOut, WHY) || "it is signed out", signedOut: true };
	if (!isObject(answer) || answer.seen === undefined || answer.seen === null || !Array.isArray(answer.news))
		return failed("it has to print { seen, news }: what it has seen now, and a list");
	const seen = JSON.stringify(answer.seen);
	if (seen.length > SEEN) return failed(`what it has seen is longer than ${SEEN} characters: keep ids or times alone`);
	const found = newsIn(answer.news);
	if (typeof found === "string") return failed(found);
	const over = typeof answer.over === "string" ? cut(answer.over, TITLE) : "";
	return { ok: true, seen, ...found, over, line: "" };
}

/**
 * What a plugin's own look answered (`OwnLooks` in `contract.server.ts`), in a script's terms, with the line that says
 * what it did. A plugin keeps what it has seen itself.
 */
export function ownAnswerIn(answer: unknown): Looked {
	if (isObject(answer) && typeof answer.failed === "string")
		return { ok: false, why: cut(answer.failed, WHY) || "it failed", signedOut: false };
	if (!isObject(answer) || typeof answer.line !== "string")
		return failed("the plugin answered neither { line, news } nor { failed }");
	const found = newsIn(Array.isArray(answer.news) ? answer.news : []);
	if (typeof found === "string") return failed(found);
	return { ok: true, seen: "", ...found, over: "", line: cut(answer.line.replace(/\s+/g, " "), TITLE) };
}

/** News as far as they have the right form, and how many were left out; a text: what is wrong with them. */
function newsIn(list: readonly unknown[]): { news: News[]; more: number } | string {
	const news: News[] = [];
	for (const one of list.slice(0, NEWS)) {
		if (!isObject(one) || typeof one.title !== "string" || one.title.trim() === "")
			return "each of its news needs a title";
		news.push({
			title: cut(one.title.replace(/\s+/g, " "), TITLE),
			text: typeof one.text === "string" ? cut(one.text, TEXT) : "",
			url: typeof one.url === "string" ? pageAt(one.url) : "",
			asks: one.asks === true,
		});
	}
	return { news, more: Math.max(0, list.length - NEWS) };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

function cut(text: string, most: number): string {
	const clean = text.trim().toWellFormed();
	return clean.length <= most ? clean : `${clean.slice(0, most - 1).toWellFormed()}…`;
}

/** `text` as an address a page may link to; empty: it is none. */
function pageAt(text: string): string {
	const url = URL.parse(text);
	return url !== null && /^https?:$/.test(url.protocol) && url.href.length <= URL_LENGTH ? url.href : "";
}
