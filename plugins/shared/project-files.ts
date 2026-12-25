// Files by which a project says something of its own to a plugin (`.pi/<folder>/<name>.md`): some fields between two lines of
// dashes, then a text. Whoever reads them says which fields there are and what is wrong with one.

/** A sentence in the page's languages. */
export type Words = { en: string; de: string };

/** What is wrong with a file, told on the page and to agents. */
export class Fault extends Error {
	readonly words: Words;
	constructor(en: string, de: string) {
		super(en);
		this.words = { en, de };
	}
}

/** How many files count, by name, and how large one may be. */
export const FILES = { max: 20, bytes: 20_000 };
/** How long a description may be. */
const DESCRIPTION = 200;

const UNREADABLE = {
	kind: new Fault("It is no plain file.", "Das ist keine gewöhnliche Datei."),
	size: new Fault("It is larger than 20,000 bytes.", "Sie ist größer als 20.000 Bytes."),
	text: new Fault("It is no UTF-8 text.", "Sie ist kein Text in UTF-8."),
};

type File = { readonly name: string; readonly text: string; readonly why: "" | keyof typeof UNREADABLE };

/** What `read` makes of the file, or its fault. */
export function readFile<T>(file: File, read: (name: string, content: string) => T): T | Fault {
	try {
		if (file.why !== "") throw UNREADABLE[file.why];
		return read(nameOf(file), file.text);
	} catch (error) {
		if (error instanceof Fault) return error;
		throw error;
	}
}

export const nameOf = ({ name }: Pick<File, "name">) => name.slice(0, -".md".length);

export function checkName(name: string): void {
	if (!/^[a-z][a-z0-9-]{0,39}$/.test(name))
		throw new Fault(
			"Its name may have small letters a to z, digits and dashes, a letter first, 40 at most.",
			"Ihr Name darf Kleinbuchstaben a bis z, Ziffern und Bindestriche haben, zuerst einen Buchstaben, höchstens 40.",
		);
}

/** It stands in what agents are told, between tags. */
export function checkDescription(description: string): void {
	if (description.length > DESCRIPTION || /[<>\p{C}\p{Zl}\p{Zp}]/u.test(description))
		throw new Fault(
			`Its description may have ${DESCRIPTION} characters, none of them < or > or invisible.`,
			`Ihre Beschreibung darf ${DESCRIPTION} Zeichen haben, darunter kein < oder > und kein unsichtbares.`,
		);
}

/** The lines `key: value` between two lines of dashes at the start, of the keys `names`, and what follows them. */
export function split(
	content: string,
	names: readonly string[],
): { readonly fields: ReadonlyMap<string, string>; readonly text: string } {
	const all = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
	const fields = new Map<string, string>();
	if (!/^---[ \t]*(\n|$)/.test(all)) return { fields, text: all.trim() };
	const found = /^---[ \t]*\n(.*?\n)??---[ \t]*(?:\n(.*))?$/s.exec(all);
	if (found === null)
		throw new Fault(
			"The fields at its start need a line --- before and after them.",
			"Die Felder am Anfang brauchen davor und danach eine Zeile ---.",
		);
	const [, head = "", text = ""] = found;
	for (const line of head.split("\n")) {
		if (line.trim() === "" || line.startsWith("#")) continue;
		const [, key = "", value = ""] = /^([\w-]+):(?:[ \t]([^\n]*))?$/.exec(line) ?? [];
		if (!names.includes(key) || fields.has(key))
			throw new Fault(
				`Its fields are ${names.join(", ")}, each once and on one line.`,
				`Ihre Felder sind ${names.join(", ")}, jedes einmal und in einer Zeile.`,
			);
		fields.set(key, value.trim().replace(/^(["'])(.*)\1$/, "$2"));
	}
	return { fields, text: text.trim() };
}
