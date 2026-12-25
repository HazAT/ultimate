// A project's own functions as their files say them: `.pi/functions/<name>.md`, some fields and then the prompt. A new name
// is a new function, a shipped one's adds to its prompt, and a file with a fault is used for nothing.
import type { ClassifierQuestion } from "@earendil-works/pi-roam/v1/worker";
import type { LandedFile } from "../branches/contract.server.ts";
import { checkDescription, checkName, Fault, nameOf, readFile, split } from "../shared/project-files.ts";
import type { OwnFunction } from "./contract.ts";
import { isShipped, SHIPPED } from "./shipped.ts";

export const FOLDER = ".pi/functions";
const FIELDS = ["name", "description", "kind", "max"];
/** Characters of an answer. */
const MAX = { usual: 200, most: 2_000 };

/** What a function asks of its model. */
export type Asked =
	| { readonly kind: "text"; readonly prompt: string; readonly max: number }
	| { readonly kind: "classify"; readonly question: ClassifierQuestion };
export type FunctionFile = OwnFunction & { readonly asked?: Asked };

export const functionsIn = (files: readonly LandedFile[]): FunctionFile[] =>
	files.map((file) => {
		const name = nameOf(file);
		const said = readFile(file, read);
		return said instanceof Fault
			? { name, kind: "text", description: "", adds: false, fault: said.words }
			: { name, fault: null, ...said };
	});

function read(name: string, content: string): Omit<FunctionFile, "name" | "fault"> {
	checkName(name);
	const { fields, text } = split(content, FIELDS);
	const named = fields.get("name");
	if (named !== undefined && named !== name)
		throw new Fault("The name in it is not the file's.", "Der Name darin ist nicht der der Datei.");
	if (text === "") throw new Fault("It has no prompt.", "Sie enthält keinen Prompt.");
	const description = fields.get("description") ?? "";
	checkDescription(description);
	const kind = fields.get("kind") ?? "text";
	if (kind !== "text" && kind !== "classify")
		throw new Fault("Its kind is text or classify.", "Ihre Art (kind) ist text oder classify.");
	const limit = fields.get("max");
	const max = limit === undefined ? MAX.usual : Number(limit);
	if (!Number.isInteger(max) || max < 1 || max > MAX.most)
		throw new Fault(
			`Its max is a number of characters from 1 to ${MAX.most}.`,
			`Ihr max ist eine Anzahl Zeichen von 1 bis ${MAX.most}.`,
		);
	if (isShipped(name)) {
		if (fields.has("kind") || limit !== undefined)
			throw new Fault(
				`${name} is a shipped function: a file adds to its prompt, and has no kind or max.`,
				`${name} ist eine mitgelieferte Funktion: Eine Datei ergänzt ihren Prompt und hat kein kind oder max.`,
			);
		const shipped = SHIPPED[name];
		const prompt = `${shipped.prompt}\n\nThis project adds:\n${text}`;
		return { kind, description, adds: true, asked: { kind: "text", prompt, max: shipped.max } };
	}
	if (description === "") throw new Fault("It needs a description.", "Sie braucht eine Beschreibung (description).");
	if (kind === "text") return { kind, description, adds: false, asked: { kind, prompt: text, max } };
	if (limit !== undefined) throw new Fault("Only a text has a max.", "Nur ein Text hat ein max.");
	return { kind, description, adds: false, asked: { kind, question: questionIn(text) } };
}

/**
 * The question: its words, then its answers as a list. `- name: meaning` for a choice, only `yes` and `no` for a yes or no,
 * and `1. meaning` for a score, lowest first.
 */
function questionIn(text: string): ClassifierQuestion {
	const [, instructions = "", list = ""] = /^(.*?)\n+((?:(?:- |\d+\. )[^\n]*(?:\n|$))+)$/s.exec(text) ?? [];
	const lines = list.split("\n").filter((line) => line !== "");
	const levels = lines.flatMap((line) => /^\d+\. +(.+)$/.exec(line)?.[1] ?? []);
	const named = lines.flatMap((line) => {
		const [, name, meaning = ""] = /^- +([\w-]+)(?:: *(.*))?$/.exec(line) ?? [];
		return name === undefined ? [] : [[name, meaning || name] as const];
	});
	const criteria = Object.fromEntries(named);
	const wrong = instructions.trim() === "" || lines.length < 2;
	if (!wrong && levels.length === lines.length)
		return { type: "score", instructions: instructions.trim(), criteria: levels };
	if (wrong || Object.keys(criteria).length !== lines.length)
		throw new Fault(
			"A classify needs a question, then two or more answers as a list: “- name: meaning” to choose one, “- yes: …” and “- no: …”, or “1. …” for a score, lowest first.",
			"Ein classify braucht eine Frage und dann zwei oder mehr Antworten als Liste: „- name: Bedeutung“ zur Auswahl, „- yes: …“ und „- no: …“ oder „1. …“ für eine Wertung, die niedrigste zuerst.",
		);
	const { yes, no } = criteria;
	return yes !== undefined && no !== undefined && lines.length === 2
		? { type: "bool", instructions: instructions.trim(), criteria: { true: yes, false: no } }
		: { type: "choice", instructions: instructions.trim(), criteria };
}
