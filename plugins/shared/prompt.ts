// A conversation's prompt taken apart, for the handoff card (`ultimate.branches`) and the details of a context
// (`ultimate.context`), so that both say the same number for the same part.
import { arr, int, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import type { Message, Tool } from "@earendil-works/pi-roam/v1/worker";
import { tokensIn } from "./figures.ts";

/** A section, a skill or a tool of the prompt: its first line, its whole text and its estimated tokens. */
export const Part = obj({ name: str(), hint: str(), text: str(), tokens: int() });
export type Part = Static<typeof Part>;

/** `skills` are listed in the section `skills`, so their tokens are part of that section's. */
export const Prompt = obj({ sections: arr(Part), skills: arr(Part), tools: arr(Part) });
export type Prompt = Static<typeof Prompt>;

export const tokensOf = (parts: readonly Part[]) => parts.reduce((sum, part) => sum + part.tokens, 0);

/** The heading Pi Roam sets above the files (AGENTS.md), a section of its own that says nothing else. */
const HEADING = "project_context";

/** The sections as people see them: a file's is named by its path and shows as the file, `where` it is only beside others of that name. */
export function shownSections(sections: readonly Part[]) {
	const shown = sections.filter(({ name }) => name !== HEADING);
	const files = shown.map(({ name }) => name).filter((name) => name.startsWith("/"));
	return shown.map((part) => {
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

/** The sections and tools in effect after `messages`: each system message changes those before it. */
export function promptOf(messages: readonly Message[]): Prompt {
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
		skills: skillsOf(sections.get("skills") ?? ""),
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

function skillsOf(listing: string): Part[] {
	const found = listing.matchAll(
		/<skill>\s*<name>([^<]*)<\/name>\s*<description>([^<]*)<\/description>\s*<location>([^<]*)<\/location>\s*<\/skill>/g,
	);
	return [...found].map(([block, name = "", description = "", location = ""]) => ({
		name: plain(name),
		hint: plain(description),
		text: `${plain(description)}\n\n${plain(location)}`,
		tokens: tokensIn(block.length),
	}));
}

const plain = (text: string) =>
	text
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&apos;", "'")
		.replaceAll("&amp;", "&");
