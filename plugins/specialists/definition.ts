// A specialist as its file says it: `.pi/specialists/<name>.md`, some fields and then its text.
import { FAMILY_NAMES } from "../agent/contract.families.ts";
import type { LandedFile } from "../branches/contract.server.ts";
import { checkDescription, checkName, Fault, nameOf, readFile, split, type Words } from "../shared/project-files.ts";
import { type Definition, SIGNS, type SpecialistId } from "./contract.ts";

export const FOLDER = ".pi/specialists";
const FILES = ["read", "bash", "write", "edit"];
const FIELDS = ["name", "description", "sign", "family", "skills", "tools", "writes"];
/** How long a name may be: what a row of the sidebar holds beside its key. */
const NAME = 24;

/** What `file` says; `fault`: why it counts for nothing. */
export type Read = { readonly id: SpecialistId } & (
	| { readonly is: Definition; readonly fault: null }
	| { readonly is: null; readonly fault: Words }
);

/** What a file or a plugin says; `by`: the plugin, empty for a landed file. */
export type Said = Read & { readonly by: string };

export function specialistIn(file: LandedFile): Read {
	const id = nameOf(file) as SpecialistId;
	const said = readFile(file, read);
	return said instanceof Fault ? { id, is: null, fault: said.words } : { id, is: said, fault: null };
}

const listOf = (value: string | undefined) => [
	...new Set(
		(value ?? "")
			.replace(/^\[(.*)\]$/, "$1")
			.split(",")
			.map((each) =>
				each
					.trim()
					.replace(/^(["'])(.*)\1$/, "$2")
					.trim(),
			)
			.filter((each) => each !== ""),
	),
];

function read(id: string, content: string): Definition {
	checkName(id);
	const { fields, text } = split(content, FIELDS);
	if (text === "") throw new Fault("It has no text.", "Sie enthält keinen Text.");
	const name = (fields.get("name") ?? `${id[0]!.toUpperCase()}${id.slice(1).replaceAll("-", " ")}`).trim();
	// It stands in what agents are told and above its messages, where @ultimate's name is taken.
	if (
		name === "" ||
		name.length > NAME ||
		/[<>@"\p{C}\p{Zl}\p{Zp}]/u.test(name) ||
		/^(?:ultimate|lander)$/i.test(name)
	)
		throw new Fault(
			`Its name may have ${NAME} characters, none of them <, >, @ or a quote, and it isn't Ultimate or Lander.`,
			`Ihr Name darf ${NAME} Zeichen haben, darunter kein <, >, @ oder Anführungszeichen, und nicht Ultimate oder Lander sein.`,
		);
	const description = fields.get("description") ?? "";
	if (description === "") throw new Fault("It needs a description.", "Sie braucht eine Beschreibung (description).");
	checkDescription(description);
	const sign = SIGNS.find((each) => each === (fields.get("sign") ?? SIGNS[0]));
	if (sign === undefined)
		throw new Fault(
			`Its sign is none of ${SIGNS.join(", ")}.`,
			`Ihr Zeichen (sign) ist keines von ${SIGNS.join(", ")}.`,
		);
	const said = fields.get("family");
	const family = FAMILY_NAMES.find((each) => each === said) ?? null;
	if (said !== undefined && family === null)
		throw new Fault(
			`Its family is none of ${FAMILY_NAMES.join(", ")}: name one of them, or leave family out.`,
			`Ihre Modellfamilie (family) ist keine von ${FAMILY_NAMES.join(", ")}: Nenne eine davon oder lass family weg.`,
		);
	const tools = listOf(fields.get("tools"));
	if (tools.length === 0 || tools.some((tool) => !/^[a-z][\w-]{0,99}$/i.test(tool)))
		throw new Fault(
			`It needs tools: ${FILES.join(", ")}, and tool groups or single tools by the full name agents see, such as mcp__blender or mcp__blender__render.`,
			`Sie braucht Werkzeuge (tools): ${FILES.join(", ")} und Werkzeuggruppen oder einzelne Werkzeuge mit dem vollen Namen, den Agenten sehen, etwa mcp__blender oder mcp__blender__render.`,
		);
	const skills = listOf(fields.get("skills"));
	if (skills.some((skill) => skill.length > 64 || /[<>`\p{C}]/u.test(skill)))
		throw new Fault(
			"Its skills are names of skills, 64 characters at most.",
			"Ihre Skills sind Namen von Skills, höchstens 64 Zeichen lang.",
		);
	const writes = listOf(fields.get("writes")).map((folder) => folder.replace(/^\.\/|\/+$/g, ""));
	if (writes.some((folder) => !isFolder(folder)))
		throw new Fault(
			"Its writes are folders from the repository's top, such as designs/parts: not the whole repository, and none that starts with a dot.",
			"Ihre Ordner (writes) gehen von oben im Repository aus, etwa designs/teile: nicht das ganze Repository und keiner, der mit einem Punkt beginnt.",
		);
	return {
		name,
		description,
		sign,
		family,
		skills,
		files: FILES.filter((tool) => tools.includes(tool)),
		tools: tools.filter((tool) => !FILES.includes(tool)),
		writes,
		text,
	};
}

/** Without a part that starts with a dot: git's own folder, and those that say what agents are told and may do. */
const isFolder = (folder: string) =>
	folder !== "" &&
	folder.split("/").every((part) => part !== "" && !part.startsWith(".")) &&
	!/[\\<>`\p{C}\p{Zl}\p{Zp}]/u.test(folder);
