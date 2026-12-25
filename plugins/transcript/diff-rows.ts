// An edit's changes as rows: from the patch of Durable's edit tool, else from the replacements it was asked for.
import type { JsonValue } from "@earendil-works/pi-roam/v1";

export type DiffRow = {
	readonly type: "add" | "del" | "context" | "hunk" | "gap";
	readonly text: string;
	readonly old?: number;
	readonly new?: number;
};

export function patchRows(patch: string): readonly DiffRow[] {
	const rows: DiffRow[] = [];
	let old = 0;
	let now = 0;
	let inHunk = false;
	for (const line of patch.split("\n")) {
		const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
		if (hunk !== null) {
			old = Number(hunk[1]);
			now = Number(hunk[2]);
			inHunk = true;
			rows.push({ type: "hunk", text: line });
		} else if (!inHunk) continue;
		else if (line.startsWith("+")) rows.push({ type: "add", text: line.slice(1), new: now++ });
		else if (line.startsWith("-")) rows.push({ type: "del", text: line.slice(1), old: old++ });
		else if (line.startsWith(" ")) rows.push({ type: "context", text: line.slice(1), old: old++, new: now++ });
	}
	return rows;
}

/** The rows of `edits`, an edit tool's argument: text the model wrote, so each part is checked. */
export function editRows(edits: JsonValue | undefined): readonly DiffRow[] {
	const rows: DiffRow[] = [];
	for (const edit of Array.isArray(edits) ? edits : [edits]) {
		if (typeof edit !== "object" || edit === null || Array.isArray(edit)) continue;
		if (rows.length > 0) rows.push({ type: "gap", text: "" });
		const { oldText, newText } = edit;
		for (const [type, text] of [
			["del", oldText],
			["add", newText],
		] as const)
			if (typeof text === "string" && text !== "")
				rows.push(...text.split("\n").map((line) => ({ type, text: line })));
	}
	return rows;
}
