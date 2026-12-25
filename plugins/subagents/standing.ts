// How a subagent stands, and its report from its last answer, which Pi Roam's row lacks. Nothing is stored; what can't be
// read is left out.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { useFound, wordsOf } from "../crew/contract.web.ts";
import { firstWords } from "../shared/first-words.ts";

export type State = "starting" | "working" | "failed" | "stopped" | "done";

export function stateOf({ run, lastActivityAt }: SubagentRow): State {
	if (run.kind === "busy") return "working";
	if (run.kind !== "idle") return run.kind;
	// Idle before its worker first reported it.
	return lastActivityAt === 0 ? "starting" : "done";
}

export const atWork = (row: SubagentRow) => ["starting", "working"].includes(stateOf(row));

/** Why it failed, as it came: what the provider sent where it did, else Pi Roam's short code (`model_error`). */
export const failureOf = ({ run }: SubagentRow): string => (run.kind === "failed" ? run.detail || run.reason : "");

/** An answer: all of it as Markdown, and its first words. */
type Report = { readonly text: string; readonly line: string };
const NONE: Report = { text: "", line: "" };

const reports = new Map<string, Report>();

/** An answer, and the results of what it called: a subagent with a form for its answer gives it in a call. */
const LAST = 6;

function reportOf(entries: readonly EntryRecord[]): Report {
	for (const { model } of entries.toSorted((a, b) => b.id - a.id)) {
		const message = model?.[0];
		if (message?.role === "toolResult" && !message.isError) {
			const reply = (message.details as { readonly reply?: unknown } | undefined)?.reply;
			if (reply !== undefined) return { text: spelled(reply), line: summed(reply) };
		}
		if (message?.role === "assistant") {
			const text = wordsOf(message.content.filter(({ type }) => type === "text")).trim();
			return { text, line: firstWords(text) };
		}
	}
	return NONE;
}

/** The last answer of `row`; none while it works and where it ended without one. */
export function useReport(session: SessionId, row: SubagentRow | undefined): Report | undefined {
	const key =
		row !== undefined && stateOf(row) === "done" ? `${session}/${row.conversation}/${row.lastActivityAt}` : undefined;
	const conversation = row?.conversation ?? ("" as ConversationKey);
	return useFound({ session, conversation }, reports, key, { order: "descending", limit: LAST }, reportOf);
}

/** An answer in a form on one line: "2 findings", "not_hit · The row goes…". */
const summed = (reply: unknown) =>
	Object.entries(reply as object)
		.filter(([, value]) => value !== "" && value !== null)
		.map(([name, value]) =>
			Array.isArray(value)
				? `${value.length} ${name}`
				: typeof value === "object"
					? name
					: firstWords(String(value)),
		)
		.join(" · ");

/** An answer in a form, as Markdown: `**findings**`, then its items. */
function spelled(value: unknown, depth = 0): string {
	if (Array.isArray(value))
		return value.length === 0
			? "–"
			: value.map((item) => `${"  ".repeat(depth)}- ${spelled(item, depth + 1).trimStart()}`).join("\n");
	if (typeof value !== "object" || value === null) return String(value);
	const fields = Object.entries(value).filter(([, each]) => each !== "" && each !== null);
	const inside = "  ".repeat(depth);
	return fields
		.map(([name, each]) =>
			Array.isArray(each) && each.length > 0
				? `${inside}**${name}**\n${depth === 0 ? "\n" : ""}${spelled(each, depth)}`
				: `${inside}**${name}:** ${typeof each === "object" ? `\n${spelled(each, depth + 1)}` : spelled(each)}`,
		)
		.join(depth === 0 ? "\n\n" : "  \n");
}
