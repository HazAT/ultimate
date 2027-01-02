// What the agents of a project with @ultimate get of the tools their session offers: Pi Roam's and Ultimate's, the
// project's own plugins and MCP servers, Radius's web search and fetch, and what the Repository setting `tools` names.
// What another project brings (a plugin from its folder, an MCP server above this project) is withheld: not listed in
// code mode's section, not found by a search for tools, and refused when called. Ultimate above all projects and
// sessions outside projects keep everything. It only takes away: nothing here gives a tool the session doesn't have.
import { createHash } from "node:crypto";
import { agentKind, type Context, reportError, withAbortSignal, withTicks } from "@earendil-works/pi-roam/v1";
import { McpServerKind } from "@earendil-works/pi-roam/v1/mcp";
import {
	AgentDoc,
	type Conversation,
	type ConversationId,
	configure,
	type Extension,
	namespacesOf,
	wrapSection,
} from "@earendil-works/pi-roam/v1/worker";
import type { HeldThing, Holding } from "@earendil-works/pi-roam/v1/worker/harness";
import { OWN_REPOSITORY_SETTINGS } from "../agent/contract.ts";

/** Radius's web search and fetch: every project's agents look things up (the principles ask them to). */
export const LOOKUPS = ["mcp__radius__tools_webSearch_run", "mcp__radius__tools_webFetch_run"];

/** How long the server may take to say which plugins are another project's, in ms. */
const LOAD_MS = 10_000;

/** An MCP server's namespace: `mcp__` and its part, whole or (`hashed`) with a hash after it that may grow. */
export type ServerGroup = { readonly name: string; readonly hashed: boolean };

/**
 * What decides it: the plugins that are another project's (`agentKind`), the servers above it and what the Repository
 * setting names; for a coordinator also the groups of Pi Roam and Ultimate it has (`COORDINATOR`) and what its @ultimate
 * gave it. A layer withholds a group and gives of it what its names name; a tool is given where no layer withholds it.
 */
export type Profile = {
	/** `null`: not known, as while the server doesn't answer: then every plugin but Pi Roam's and Ultimate's counts as another's. */
	readonly elsewhere: readonly string[] | null;
	readonly above: readonly ServerGroup[];
	readonly named: readonly string[];
	readonly coordinator?: { readonly given: readonly string[] };
};

/**
 * Pi Roam's and Ultimate's groups a coordinator has: what the work of a branch calls (its branch, tests and helpers, asking,
 * the way to @ultimate, what shows work: widgets, documents, boards, terminals, port forwards, pictures, review comments,
 * wake-ups, the docs). Settings and switches of places, plugins, MCP servers, sessions and models are @ultimate's to give.
 */
export const COORDINATOR = [
	"ultimate__branches__repository",
	"ultimate__crew__tools",
	"ultimate__automations__schedule",
	"ultimate__functions__tools",
	"pi__subagents__tools",
	"pi__context__tools",
	"pi__agent_to_agent__messages",
	"pi__things__workspace",
	"pi__html_widgets__widget",
	"pi__markdown_documents__document",
	"pi__canvas__board",
	"pi__terminals__tools",
	"pi__ports__forwards",
	"pi__model_tools__tools",
	"pi__vcs__tools",
	"pi__docs__tools",
];

/** The tool that gives a coordinator more (`tools.ts`). */
export const GIVE = "ultimate__crew__tools__give";

/** Every group `extensions` bring or declare. */
function groupsOf(extensions: readonly Extension[]): Set<string> {
	const groups = new Set<string>();
	for (const namespace of namespacesOf(extensions).values()) groups.add(namespace.name);
	for (const { namespace, namespaces = [] } of extensions) {
		if (namespace) groups.add(namespace.name);
		for (const each of namespaces) groups.add(each.name);
	}
	return groups;
}

/** A layer: which groups it withholds, and what it gives of them all the same, by their exact names. */
type Layer = { readonly outside: (group: string) => boolean; readonly names: readonly string[] };

/** Whether `names` give tool `name` of `group`, or the whole group: exactly, never by what a name only starts with. */
const gives = (names: readonly string[], name: string, group: string) => names.includes(name) || names.includes(group);

/** Pi Roam's and Ultimate's own groups, which a project's profile never withholds. */
const isOurs = (group: string) => /^(pi|earendil|ultimate)__/.test(group);

function layersOf({ elsewhere, above, named, coordinator }: Profile): Layer[] {
	const project: Layer = {
		outside: (group) =>
			group.startsWith("mcp__")
				? above.some(({ name, hashed }) => group === name || (hashed && group.startsWith(name)))
				: elsewhere === null
					? !isOurs(group)
					: elsewhere.some((plugin) => group === plugin || group.startsWith(`${plugin}__`)),
		names: [...named, ...LOOKUPS],
	};
	if (coordinator === undefined) return [project];
	return [project, { outside: (group) => isOurs(group) && !COORDINATOR.includes(group), names: coordinator.given }];
}

/** Whose the conversation is: @ultimate's, a coordinator's, another agent's of the project, or a helper's or thread's. */
export type Who = "ultimate" | "coordinator" | "member" | "helper";

/** The way to a tool withheld, for `who`. */
const WAY: Record<Who, { readonly one: string; readonly it: string }> = {
	ultimate: {
		one: "Add one the project's work needs to the Repository setting `tools`.",
		it: `Where the project's work needs it, add it to the Repository setting \`tools\` (${OWN_REPOSITORY_SETTINGS}), then call it again.`,
	},
	coordinator: {
		one: "If your work needs one, ask @ultimate for it by name: it can give this branch more.",
		it: `If your work needs it, ask @ultimate for it by its name: it can give this branch more (${GIVE}), then you call it again.`,
	},
	member: { one: "Ask @ultimate if your work needs one.", it: "If your work needs it, ask @ultimate for it." },
	helper: { one: "Say in your answer if your work needs one.", it: "Say in your answer what needs it." },
};

/**
 * Where tool `name` of `extensions` belongs: its group, else the plugin whose extension brings it, by the names agents read;
 * and whether the model calls it itself (`direct`, as Pi Roam's allowlists tell it: `callers` left out or naming the
 * model), which only the project's layer judges: a coordinator keeps every direct tool (`read`, `bash`, `ask`, its branch's).
 */
export function ownerOf(name: string, extensions: readonly Extension[]) {
	const extension = extensions.find(({ tools = [] }) => tools.some((tool) => tool.name === name));
	const tool = extension?.tools?.find((each) => each.name === name);
	const direct = tool !== undefined && (tool.callers === undefined || tool.callers.includes("model"));
	const group = namespacesOf(extensions).get(name)?.name;
	if (group !== undefined) return { group, direct };
	// An extension of a plugin is named after it (`poe2.radar.tools`); Durable's own (`codemode`) are nobody's.
	return { group: extension?.name.includes(".") ? agentKind(extension.name) : undefined, direct };
}

/** Whether tool `name`, of group `group` (none: nobody's), is given by `profile`; `direct`: one the model calls itself. */
export function isGivenTool(name: string, group: string | undefined, profile: Profile, direct = false): boolean {
	if (group === undefined) return true;
	const layers = layersOf(profile);
	return (direct ? layers.slice(0, 1) : layers).every(
		({ outside, names }) => !outside(group) || gives(names, name, group),
	);
}

/** The groups of `extensions` that `profile` withholds, and of each the single tools it gives all the same. */
export function withheldOf(extensions: readonly Extension[], profile: Profile) {
	const layers = layersOf(profile);
	const namespaces = namespacesOf(extensions);
	return [...groupsOf(extensions)]
		.filter((group) => layers.some(({ outside, names }) => outside(group) && !names.includes(group)))
		.sort()
		.map((group) => ({
			group,
			given: extensions.flatMap(({ tools = [] }) =>
				tools.flatMap(({ name }) =>
					namespaces.get(name)?.name === group && isGivenTool(name, group, profile)
						? [name.slice(group.length + 2)]
						: [],
				),
			),
		}));
}

/** The tools of `extensions` that `profile` withholds. */
export function withheldTools(extensions: readonly Extension[], profile: Profile) {
	return extensions.flatMap(({ tools = [] }) =>
		tools.filter(({ name }) => {
			const { group, direct } = ownerOf(name, extensions);
			return !isGivenTool(name, group, profile, direct);
		}),
	);
}

/**
 * Code mode's section without the groups withheld whole, and a line that names what is withheld and the way to it. A
 * group partly given keeps its line: `api()` lists only what is given of it.
 */
export function profileText(text: string, extensions: readonly Extension[], profile: Profile, who: Who) {
	const withheld = withheldOf(extensions, profile);
	if (withheld.length === 0) return text;
	const lines = text.split("\n");
	const groupOf = (line: string) => /^- ([a-z]\w*__\w+)/.exec(line)?.[1];
	const listed = new Set(lines.map(groupOf));
	const whole = new Set(withheld.flatMap(({ group, given }) => (given.length === 0 ? [group] : [])));
	// Those the section never listed (a place's settings and switches) are found only by a search, which skips them now.
	const named = withheld.flatMap(({ group, given }) =>
		!listed.has(group) ? [] : given.length === 0 ? [group] : [`${group} (all but ${given.join(", ")})`],
	);
	const kept = lines.filter((line) => !whole.has(groupOf(line) ?? ""));
	const more = withheld.length > named.length ? "some that change this Pi's settings" : "";
	const all = [...named, ...(more ? [more] : [])].join(", ");
	return [
		...kept,
		`Withheld ${who === "coordinator" ? "for this branch" : "in this project"}: ${all}. ${WAY[who].one}`,
	].join("\n");
}

/** What an agent is told of a call of tool `name`, of group `group`, that `profile` withholds. */
export function refusalOf(name: string, group: string | undefined, profile: Profile, who: Who): string {
	const { coordinator: _, ...project } = profile;
	const why =
		profile.coordinator !== undefined && isGivenTool(name, group, project, false)
			? `a coordinator doesn't get ${group} by itself`
			: "it belongs to another project, or to the whole Pi";
	return `${name} is withheld here: ${why}. ${WAY[who].it}`;
}

/**
 * The namespaces of the MCP servers `holding` has above `depth`, how far above the session its project is (a held
 * thing's depth counts up from the session): a server's is `mcp__` and the part of its
 * alias or name; of servers with the same part the nearest keeps it, the others get a hash after it (`pi.mcp`'s rule).
 */
export function serversAbove(holding: Holding | undefined | null, depth: number): ServerGroup[] {
	// The slot named after a kind holds that kind's things.
	const held = (holding?.things.get(McpServerKind.name) ?? []) as unknown as readonly HeldThing<
		typeof McpServerKind
	>[];
	const parts = held.flatMap((server) => {
		// Without Use it gives no tools.
		const use = server.granted.has("use") ? withTicks(server.ref, "use") : undefined;
		return use === undefined ? [] : [{ server, part: namePart(use.alias.value || server.ref.name.value) }];
	});
	return parts.flatMap(({ server, part }) => {
		if (server.depth <= depth) return [];
		const nearest = parts.findLast((each) => each.part === part)?.server === server;
		const hash = createHash("sha256").update(server.thing).digest("hex").slice(0, 6);
		return [nearest ? { name: `mcp__${part}`, hashed: false } : { name: `mcp__${part}_${hash}`, hashed: true }];
	});
}

/** A server's name as a part of its tools' names, as `pi.mcp` makes it (`code-mode-tools.ts`, `namePart`, 30 at most). */
function namePart(name: string): string {
	const part = name
		.replace(/[^A-Za-z0-9]+/g, "_")
		.replace(/^_|_$/g, "")
		.slice(0, 30)
		.replace(/_$/, "");
	return part === "" ? "server" : part;
}

/**
 * Has the main conversation's requests offer no tool `profile` withholds, so a search for tools finds none; by name,
 * once for each change. A chat whose tools another plugin lists exactly (a specialist's) is left as it is.
 */
export async function narrowMain(
	conversation: Conversation,
	withheld: ReturnType<typeof withheldTools>,
	context: Context,
): Promise<void> {
	const wanted = withheld.map(({ name }) => name).join();
	await conversation.commit(async (tx) => {
		const { tools } = await tx.doc(AgentDoc, conversation.id);
		if (Array.isArray(tools)) return;
		const now = tools?.remove.join() ?? "";
		if (now !== wanted)
			await configure(tx, conversation.id, { tools: withheld.length === 0 ? null : { remove: [...withheld] } });
	}, context);
}

/** What the server says decides it (`ToolProfile`); `elsewhere: null` while it never answered. */
export type Told = { readonly elsewhere: readonly string[] | null; readonly given: readonly string[] };

/**
 * Asks the server what decides it: `fresh` at each request, so a grant counts from the next one; `last` for each tool
 * call, what the request's look said. A failure keeps the last answer, and before any, every other plugin is withheld.
 */
export function toldOf(
	ask: (context: Context) => Promise<Readonly<{ elsewhere: readonly string[]; given: readonly string[] }>>,
) {
	let last: Told | undefined;
	const fresh = async (context: Context): Promise<Told> => {
		try {
			last = await ask(withAbortSignal(AbortSignal.timeout(LOAD_MS), context));
			return last;
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			reportError("crew: what decides the tools here; the last answer counts", error, context);
			return last ?? { elsewhere: null, given: [] };
		}
	};
	return { fresh, last: (context: Context) => (last === undefined ? fresh(context) : Promise.resolve(last)) };
}

/** Code mode's section of a conversation of a project's agent, as `profileOf` has it. */
export function profileSection(
	profileOf: (
		conversation: ConversationId,
		extensions: readonly Extension[],
		context: Context,
	) => Promise<{ readonly profile: Profile; readonly who: Who } | undefined>,
) {
	return wrapSection("codemode", (base) => ({
		...base,
		render: async (input, context) => {
			const text = await base.render(input, context);
			const now = text && (await profileOf(input.conversationId, input.agent.extensions, context));
			return text && now ? profileText(text, input.agent.extensions, now.profile, now.who) : text;
		},
	}));
}
