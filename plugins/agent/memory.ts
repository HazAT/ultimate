// The project memory's rules: what an op may say, a batch that applies whole or not at all, and the texts agents read.

import { type EpochMs, invalid, type SessionId } from "@earendil-works/pi-roam/v1";
import type {
	GlobalMemory,
	GlobalMemoryKind,
	GlobalMemoryLine,
	Memory,
	MemoryKind,
	MemoryOp,
	MemorySource,
} from "./contract.ts";

export const MEMORY_LIMIT = 150;
/** What a line and a body are asked to keep to, and what is refused: a few characters too many never cost a batch. */
const LINE_CHARS = 120;
const LINE_LIMIT = 160;
const BODY_CHARS = 2_000;
const BODY_LIMIT = 2_500;
const ARCHIVE_BODY_CHARS = 10_000;
const SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
const KINDS: readonly unknown[] = ["decision", "fact", "lesson", "archive"] satisfies MemoryKind[];
/** The global @ultimate's, which has `taste` too. */
const GLOBAL_KINDS: readonly unknown[] = [
	"decision",
	"fact",
	"lesson",
	"archive",
	"taste",
] satisfies GlobalMemoryKind[];

/** The limits, as the `remember` tool says them. */
export const MEMORY_RULES =
	`slug kebab-case, at most 48 characters; line one line of at most ${LINE_CHARS} characters; body at most ` +
	`${BODY_CHARS} characters, ${ARCHIVE_BODY_CHARS} for kind archive; at most ${MEMORY_LIMIT} memories`;

/** `value` (a model's, so untrusted) as an op; refused naming the op and what is wrong. */
function parseOp(value: unknown, index: number, kinds: readonly unknown[]): MemoryOp {
	const fail = (why: string) => refused(index, why);
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw fail("expected an object");
	const { op, slug, kind, line, body, source } = value as Record<string, unknown>;
	if (op !== "add" && op !== "update" && op !== "delete") throw fail("op must be add, update or delete");
	if (typeof slug !== "string" || !SLUG.test(slug))
		throw fail(`slug must match ${SLUG.source}, got ${JSON.stringify(slug)}`);
	if (op === "delete") return { op, slug };
	const fields: { kind?: MemoryKind; line?: string; body?: string; source?: MemorySource } = {};
	if (kind !== undefined) {
		if (!kinds.includes(kind)) throw fail(`kind must be ${kinds.join(", ")}`);
		fields.kind = kind as MemoryKind;
	}
	if (line !== undefined) {
		if (typeof line !== "string" || line.trim() === "" || /[\r\n]/.test(line.trim()))
			throw fail("line must be one non-empty line");
		fields.line = line.trim();
		if (fields.line.length > LINE_LIMIT)
			throw fail(
				`line is ${fields.line.length} characters; more than ${LINE_LIMIT} is refused: shorten it to ${LINE_CHARS} and move detail into the body`,
			);
	}
	if (body !== undefined) {
		if (typeof body !== "string" || body.trim() === "") throw fail("body must be non-empty text");
		fields.body = body.trim();
	}
	if (source !== undefined) fields.source = parseSource(source, fail);
	if (op === "update") {
		if (Object.keys(fields).length === 0) throw fail("update changes nothing");
		return { op, slug, ...fields };
	}
	if (fields.kind === undefined || fields.line === undefined || fields.body === undefined)
		throw fail("add needs kind, line and body");
	return { op, slug, ...fields, kind: fields.kind, line: fields.line, body: fields.body };
}

function parseSource(value: unknown, fail: (why: string) => Error): MemorySource {
	const { session, entry } = (value ?? {}) as Record<string, unknown>;
	if (typeof session !== "string" || session === "" || !Number.isSafeInteger(entry) || (entry as number) < 1)
		throw fail("source must be { session, entry }: a session's id and an entry's number");
	return { session: session as SessionId, entry: entry as number };
}

/**
 * `current` after the batch `ops`, and what it did in words; any bad op or broken limit throws, changing nothing. Kind
 * `taste` only with `taste`: the global @ultimate's.
 */
export function applied(
	current: ReadonlyMap<string, Memory>,
	ops: readonly unknown[],
	now: EpochMs,
	{ taste = false }: { readonly taste?: boolean } = {},
): { readonly memories: ReadonlyMap<string, Memory>; readonly done: string } {
	const memories = new Map(current);
	const done: Record<MemoryOp["op"], Set<string>> = { add: new Set(), update: new Set(), delete: new Set() };
	const kinds = taste ? GLOBAL_KINDS : KINDS;
	for (const [index, op] of ops.map((each, at) => parseOp(each, at, kinds)).entries()) {
		const before = memories.get(op.slug);
		if (op.op === "add") {
			if (before !== undefined) throw refused(index, `${op.slug} exists; update it instead`);
			const { op: _, ...memory } = op;
			memories.set(op.slug, { ...memory, updated: now });
		} else if (before === undefined) throw refused(index, `no memory ${op.slug}`);
		else if (op.op === "delete") memories.delete(op.slug);
		else {
			const { op: _, ...fields } = op;
			memories.set(op.slug, { ...before, ...fields, updated: now });
		}
		const after = memories.get(op.slug);
		if (after !== undefined) checkBody(after, index);
		done[op.op].add(op.slug);
	}
	if (memories.size > MEMORY_LIMIT)
		throw invalid(
			"args",
			`agent: ${memories.size} memories exceed the limit of ${MEMORY_LIMIT}; merge or delete some instead of adding`,
		);
	const said = [
		["added", done.add],
		["updated", done.update],
		["deleted", done.delete],
	] as const;
	const words = said.filter(([, slugs]) => slugs.size > 0).map(([verb, slugs]) => `${verb} ${[...slugs].join(", ")}`);
	return { memories, done: `Memory: ${words.join("; ")}.` };
}

/** Refuses a body past its kind's limit, counted in characters (code points). */
function checkBody({ kind, body }: Memory, index: number): void {
	const [asked, limit] = kind === "archive" ? [ARCHIVE_BODY_CHARS, ARCHIVE_BODY_CHARS] : [BODY_CHARS, BODY_LIMIT];
	const characters = [...body].length;
	if (characters > limit)
		throw refused(
			index,
			`body is ${characters} characters; for kind ${kind} more than ${limit} is refused: shorten it to ${asked} or split it`,
		);
}

function refused(index: number, why: string): Error {
	return invalid("args", `agent: Op ${index + 1}: ${why}`);
}

/** A memory's index line. */
export function indexLine({ slug, kind, line, updated }: GlobalMemoryLine): string {
	return `${slug} [${kind}] — ${line} (updated ${new Date(updated).toISOString().slice(0, 10)})`;
}

/** A whole memory, as the `memory` tool gives it. */
export function memoryText(memory: GlobalMemory): string {
	const { source, body } = memory;
	const from = source === undefined ? [] : [`Source: session ${source.session}, entry ${source.entry}`];
	return [indexLine(memory), ...from, "", body].join("\n");
}
