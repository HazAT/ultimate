// A project's own agents as their files say them: `.pi/agents/<name>.md`, some fields and then the instructions. A new
// name is a new helper, a shipped helper's name adds to that one, and a file with a fault is used for nothing.
import type { LandedFile } from "../branches/contract.server.ts";
import { checkDescription, checkName, Fault, nameOf, readFile, split } from "../shared/project-files.ts";
import type { OwnAgent } from "./agents.ts";
import { FAMILY_NAMES } from "./families.ts";
import { ROLES } from "./roles.ts";

export const AGENTS_FOLDER = ".pi/agents";
/** Pi Roam's names for the tools a file may name. */
const TOOLS = ["read", "bash", "write", "edit"];

/** What people see of one, and its instructions; those are empty with a fault. */
export type OwnFile = OwnAgent & { readonly text: string };

export const isShipped = (name: string): name is keyof typeof ROLES => Object.hasOwn(ROLES, name);

/** The agents `files` say. */
export const agentsIn = (files: readonly LandedFile[]): OwnFile[] => files.map(agentIn);

const NOTHING = { description: "", tools: [], family: null, adds: false, text: "" };

function agentIn(file: LandedFile): OwnFile {
	const name = nameOf(file);
	const said = readFile(file, read);
	return said instanceof Fault ? { ...NOTHING, name, fault: said.words } : { name, fault: null, ...said };
}

const FIELDS = ["name", "description", "tools", "family"];

function read(name: string, content: string): Omit<OwnFile, "name" | "fault"> {
	checkName(name);
	if (name === "ultimate" || name === "coordinator")
		throw new Fault(
			`${name} is no helper. What it should know about this project belongs in AGENTS.md.`,
			`${name} ist kein Helfer. Was er über dieses Projekt wissen soll, gehört in AGENTS.md.`,
		);
	const { fields, text } = split(content, FIELDS);
	const named = fields.get("name");
	if (named !== undefined && named !== name)
		throw new Fault("The name in it is not the file's.", "Der Name darin ist nicht der der Datei.");
	if (text === "") throw new Fault("It has no instructions.", "Sie enthält keine Anweisungen.");
	const adds = isShipped(name);
	const description = fields.get("description") ?? "";
	if (description === "" && !adds)
		throw new Fault("It needs a description.", "Sie braucht eine Beschreibung (description).");
	checkDescription(description);
	const listed = fields.get("tools");
	if (adds && listed !== undefined)
		throw new Fault(
			`${name} is a shipped helper and keeps its tools: leave out tools.`,
			`${name} ist ein mitgelieferter Helfer und behält seine Werkzeuge: Lass tools weg.`,
		);
	const tools = (listed ?? "")
		.replace(/^\[(.*)\]$/, "$1")
		.split(",")
		.map((tool) => tool.trim())
		.filter((tool) => tool !== "");
	if (!adds && (tools.length === 0 || tools.some((tool) => !TOOLS.includes(tool))))
		throw new Fault(
			`It needs tools, one or more of ${TOOLS.join(", ")}.`,
			`Sie braucht Werkzeuge (tools), eines oder mehrere von ${TOOLS.join(", ")}.`,
		);
	const said = fields.get("family");
	if (adds && said !== undefined)
		throw new Fault(
			`${name} is a shipped helper and keeps its model family: leave out family.`,
			`${name} ist ein mitgelieferter Helfer und behält seine Modellfamilie: Lass family weg.`,
		);
	const family = FAMILY_NAMES.find((each) => each === said) ?? null;
	if (said !== undefined && family === null)
		throw new Fault(
			`Its family is none of ${FAMILY_NAMES.join(", ")}: name one of them, or leave family out.`,
			`Ihre Modellfamilie (family) ist keine von ${FAMILY_NAMES.join(", ")}: Nenne eine davon oder lass family weg.`,
		);
	return {
		description,
		tools: adds ? [...ROLES[name].tools] : TOOLS.filter((tool) => tools.includes(tool)),
		family,
		adds,
		text,
	};
}
