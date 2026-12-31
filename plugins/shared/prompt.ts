// A conversation's prompt taken apart, for the handoff card (`ultimate.branches`) and the details of a context
// (`ultimate.context`), so that both say the same number for the same part.
import { arr, bool, int, nul, obj, type Static, str, union } from "@earendil-works/pi-roam/v1";
import type { Message, Tool } from "@earendil-works/pi-roam/v1/worker";
import { tokensIn } from "./figures.ts";

/** A section, a skill or a tool of the prompt: its first line, its whole text and its estimated tokens. */
export const Part = obj({ name: str(), hint: str(), text: str(), tokens: int() });
export type Part = Static<typeof Part>;

/**
 * A skill the prompt lists: its `SKILL.md`, whether that lies in the home folder or the project, and the tokens of the
 * whole file once the conversation read it (`null`: not read, or no longer in what it holds).
 */
export const Skill = obj({
	name: str(),
	hint: str(),
	text: str(),
	tokens: int(),
	path: str(),
	home: bool(),
	read: union([int(), nul()]),
});
export type Skill = Static<typeof Skill>;

/** `skills` are listed in the section `skills`, so their tokens are part of that section's. */
export const Prompt = obj({ sections: arr(Part), skills: arr(Skill), tools: arr(Part) });
export type Prompt = Static<typeof Prompt>;

export const tokensOf = (parts: readonly Part[]) => parts.reduce((sum, part) => sum + part.tokens, 0);

/** The heading Pi Roam sets above the files (AGENTS.md), a section of its own that says nothing else. */
const HEADING = "project_context";

/** The sections as people see them: a file's is named by its path and shows as the file, `where` it is only beside others of that name. */
export function shownSections(sections: readonly Part[]) {
	const shown = sections.filter(({ name }) => name !== HEADING);
	const files = shown.map(({ name }) => name).filter((name) => name.startsWith("/"));
	return shown.map((part) => {
		// A project's file for coordinators (`handed.ts`) is named by its path in the worktree.
		if (part.name.startsWith("./")) return { part, label: part.name.slice(2), where: "" };
		if (!part.name.startsWith("/")) return { part, label: part.name, where: "" };
		const folders = part.name.split("/");
		const label = folders.pop()!;
		const others = files.filter((file) => file !== part.name && file.endsWith(`/${label}`));
		let where = "";
		// The end of its path, as long as another one's ends like it.
		while (others.some((file) => file.endsWith(`/${where}${label}`)) && folders.length > 1)
			where = `${folders.pop()}/${where}`;
		return { part, label, where: where.replace(/\/$/, "") };
	});
}

/**
 * The sections and tools in effect after `messages`: each system message changes those before it. A skill counts as
 * read where one of `read` (else `messages`) reads its file whole; `home` is the home folder of the machine, if known.
 */
export function promptOf(messages: readonly Message[], read: readonly Message[] = messages, home?: string): Prompt {
	const sections = new Map<string, string>();
	const tools = new Map<string, Tool>();
	for (const message of messages) {
		if (message.role !== "system") continue;
		for (const [name, text] of Object.entries(message.sections ?? {}))
			if (text === null) sections.delete(name);
			else sections.set(name, text);
		for (const { name } of message.toolsRemoved ?? []) tools.delete(name);
		for (const tool of message.toolsAdded ?? []) tools.set(tool.name, tool);
	}
	return {
		sections: [...sections].map(([name, text]) => ({
			name,
			hint: firstLine(text),
			text,
			tokens: tokensIn(text.length),
		})),
		skills: skillsOf(sections.get("skills") ?? "", read, home),
		tools: [...tools.values()].map((tool) => ({
			name: tool.name,
			hint: firstLine(tool.description),
			text: wordsOf(tool),
			tokens: tokensIn(JSON.stringify(tool).length),
		})),
	};
}

/** What a tool does and takes, whole. */
export const wordsOf = ({ description, parameters }: Pick<Tool, "description" | "parameters">) =>
	`${description}\n\n${JSON.stringify(parameters, null, 2)}`;

/** The first line that says something: no tag, without the marks of a heading or a list. */
export function firstLine(text: string): string {
	for (const line of text.split("\n")) {
		const words = line.replace(/^[#>*\-\s]+/, "").trim();
		if (words !== "" && !words.startsWith("<")) return words;
	}
	return "";
}

function skillsOf(listing: string, messages: readonly Message[], home: string | undefined): Skill[] {
	const found = listing.matchAll(
		/<skill>\s*<name>([^<]*)<\/name>\s*<description>([^<]*)<\/description>\s*<location>([^<]*)<\/location>\s*<\/skill>/g,
	);
	const read = readWhole(messages);
	return [...found].map(([block, name = "", description = "", location = ""]) => {
		const path = plain(location);
		return {
			name: plain(name),
			hint: plain(description),
			text: `${plain(description)}\n\n${path}`,
			tokens: tokensIn(block.length),
			path,
			home: isHome(path, home),
			read: read.get(path) ?? null,
		};
	});
}

/**
 * Whether the skill file `path` is one of the home folder's (`~/.config/pi/skills`, `~/.agents/skills`), not the
 * project's: told by its path, with `home` where it is known, as the machine it lies on may be another. A link counts
 * where it lies.
 */
export const isHome = (path: string, home?: string) =>
	/\/\.config\/pi\/skills\//.test(path) ||
	(home !== undefined && path.startsWith(`${home.replace(/\/$/, "")}/.agents/skills/`)) ||
	/^(?:\/home\/[^/]+|\/Users\/[^/]+|\/root)\/\.agents\/skills\//.test(path);

/** `cat` of one file, as an agent reads a skill with `bash`. */
const CAT = /^\s*cat\s+(["']?)([^\s"'|;&<>]+)\1\s*$/;

/** The file a tool call reads whole (`read` without `offset` or `limit`, a lone `cat`), if it does. */
export function readWholeBy(name: string, args: Record<string, unknown>): string | undefined {
	if (name === "read")
		return typeof args.path === "string" && args.offset === undefined && args.limit === undefined
			? args.path
			: undefined;
	return name === "bash" && typeof args.command === "string" ? CAT.exec(args.command)?.[2] : undefined;
}

/** The files `messages` read whole, with the tokens of what they got: by a tool, or as a skill a person named. */
function readWhole(messages: readonly Message[]): Map<string, number> {
	const asked = new Map<string, string>();
	const read = new Map<string, number>();
	for (const message of messages) {
		if (message.role === "assistant")
			for (const part of message.content) {
				if (part.type !== "toolCall") continue;
				const path = readWholeBy(part.name, part.arguments as Record<string, unknown>);
				if (path !== undefined) asked.set(part.id, path);
			}
		else if (message.role === "toolResult") {
			const path = asked.get(message.toolCallId);
			if (path === undefined || message.isError) continue;
			const text = message.content.reduce((sum, part) => sum + (part.type === "text" ? part.text.length : 0), 0);
			read.set(path, tokensIn(text));
		} else if (message.role === "user")
			for (const text of typeof message.content === "string"
				? [message.content]
				: message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])))
				for (const [block, path = ""] of text.matchAll(/<skill name="[^"]*" location="([^"]*)">[\s\S]*?<\/skill>/g))
					read.set(path, tokensIn(block.length));
	}
	return read;
}

const plain = (text: string) =>
	text
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&apos;", "'")
		.replaceAll("&amp;", "&");
