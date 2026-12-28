// `StartPrompt` on a session's worker, read from what the model was sent, never rendered anew.
import { homedir } from "node:os";
import { type Context, type FacetHost, kindOfAgent, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess, CODEMODE_TOOL_NAME, namespacesOf, SystemEntry } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { firstLine, type Prompt, promptOf, tokensOf, wordsOf } from "../shared/prompt.ts";
import { refused } from "./own.ts";
import { type ScriptTools, StartPrompt } from "./start-prompt.ts";

/** How many entries from the start on the first request is looked for. */
const LOOKED = 100;

/** How the namespace of an MCP server's tools begins. */
const SERVER = "mcp__";

export function serveStartPrompt(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		StartPrompt,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const find = async (key: ConversationKey, ctx: Context) => {
				const open = await until(harness, (found) => found !== undefined, ctx);
				const conversation = await open!.durable.conversation(conversationId(key), ctx);
				if (conversation === undefined) throw refused(`no conversation ${key} here`);
				return conversation;
			};
			const read = async (key: ConversationKey, ctx: Context): Promise<Prompt | null> => {
				const conversation = await find(key, ctx);
				const { items } = await conversation.entries({ order: "ascending" }, LOOKED, undefined, ctx);
				const system = items.find((entry) => SystemEntry.is(entry))?.model?.[0];
				// Which skills it read is looked for in what its context holds now.
				return system?.role === "system"
					? promptOf([system], (await conversation.context(ctx)).messages, homedir())
					: null;
			};
			return {
				size: async ({ conversation }, ctx) => {
					const prompt = await read(conversation, ctx);
					return (
						prompt && {
							sections: tokensOf(prompt.sections),
							tools: tokensOf(prompt.tools),
							skills: prompt.skills.length,
						}
					);
				},
				read: ({ conversation }, ctx) => read(conversation, ctx),
				scripts: async ({ conversation }, ctx) => {
					const given = new Set((await read(conversation, ctx))?.tools.map(({ name }) => name));
					const agent = await (await find(conversation, ctx)).agent(ctx);
					if (!given.has(CODEMODE_TOOL_NAME)) return [];
					const namespaces = namespacesOf(agent.extensions);
					const groups = new Map<string, ScriptTools>();
					for (const tool of agent.callable) {
						const namespace = namespaces.get(tool.name)?.name;
						if (namespace === undefined || given.has(tool.name)) continue;
						const owner = ownerOf(namespace);
						const group = groups.get(owner) ?? {
							plugin: owner.startsWith(SERVER) ? "" : (kindOfAgent(owner) ?? ""),
							name: owner.replace(SERVER, ""),
							tools: [],
						};
						groups.set(owner, group);
						group.tools.push({
							name: tool.name.replace(`${owner}__`, "").replaceAll("__", "."),
							hint: firstLine(tool.description),
							text: `${tool.name}\n\n${wordsOf(tool)}`,
						});
					}
					return [...groups.values()];
				},
			};
		},
		{ admit: admitBySessionAccess(StartPrompt) },
	);
}

/** The start of a tool's name that says whose it is: a plugin's (`pi__docs`) or an MCP server's (`mcp__tracker`). */
const ownerOf = (namespace: string) =>
	namespace.startsWith(SERVER) ? namespace : namespace.slice(0, namespace.lastIndexOf("__"));
