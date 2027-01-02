// Messages to other agents on the sessions' own processes: what became of one, read from the record Pi Roam keeps of it; what
// the chat it was written in shows and its agent is told of it; and what an agent reads of a name in a message.
import {
	allow,
	type Context,
	constant,
	deny,
	type FacetHost,
	type FacetSelf,
	type JsonValue,
	type PiRoamPrincipal,
	until,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import type { MentionType } from "@earendil-works/pi-roam/v1/mentions";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import { ASK } from "../ask/contract.ts";
import { answerOf } from "../shared/answer-of.ts";
import { leave } from "../shared/leave.ts";
import {
	AgentMention,
	AnsweredEntry,
	AskedEntry,
	BackMention,
	CoordinatorMention,
	CrossWorker,
	HeardEntry,
	heardText,
	SHOWN_MAX,
	SpecialistMention,
	type Which,
} from "./at.ts";
import { crewPlugin } from "./plugin.ts";

/** How an answer is read. */
const READING = { ask: ASK, max: SHOWN_MAX };

const PLUGIN = { kind: "plugin", plugin: crewPlugin.name, name: "Another agent" } as const;

export function serveCrossWorker(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		CrossWorker,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const opened = async (context: Context) => {
				const open = (await until(harness, (now) => now !== undefined, context))!;
				await open.ready(context);
				return open;
			};
			const show = async (at: ConversationKey, id: string, kind: string, data: JsonValue, context: Context) => {
				const requestId = `${crewPlugin.name}:${id}`;
				await leave(harness, { conversation: at, requestId, kind, data }, context);
			};
			return {
				look: async ({ conversation, request, known }, context) =>
					answerOf(await opened(context), conversation, request, known, READING, context),
				asked: async ({ conversation, data }, context) => {
					await show(conversation, `asked:${data.person}:${data.cross}`, AskedEntry.kind, data, context);
					return null;
				},
				ready: async (context) => {
					await opened(context);
					return null;
				},
				answered: async ({ conversation, data: now, brought }, context) => {
					// One that didn't arrive may still do so, and one held back be brought in.
					const how = now.end === "unsent" ? "unsent" : brought ? "brought" : "answered";
					const id = `${how}:${now.person}:${now.cross}`;
					// Shown at once, while the agent's part waits for the next step of a run under way.
					await show(conversation, id, AnsweredEntry.kind, now, context);
					// Cut off after that, another try may know it otherwise: the agent is told what stands there.
					const { durable } = await opened(context);
					const found = await durable.conversation(conversationId(conversation), context);
					const shown = await found?.commit(async (tx) => {
						const record = await tx.submissionByRequest(found.id, `${crewPlugin.name}:${id}`);
						return record?.entry === undefined ? undefined : tx.entry(AnsweredEntry, record.entry);
					}, context);
					const data = shown?.data ?? now;
					// With the sender in front, as every input has it, but as no drawn input, which the page would show.
					const { content } = inputDraft(PLUGIN, heardText(data), []);
					const heard = { kind: HeardEntry.kind, data: { cross: data.cross }, content };
					await leave(harness, { conversation, requestId: `${crewPlugin.name}:heard:${id}`, ...heard }, context);
					return { end: data.end };
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("crew: the server alone asks this")),
		},
	);
}

/** Whom a name of an agent means, as seen where it was typed: an @ultimate is named by its project. */
const WHOM: Readonly<Record<Which, string>> = {
	own: "the @ultimate of the project it was written in, named by that project",
	other: "the @ultimate of another project, named by that project",
	global: "Ultimate, the agent above all projects",
	coordinator: "a branch's coordinator",
	specialist: "a chat of a specialist",
};

/** What an agent reads of a name in a message to it. The person typed the name; what the agent may do there is asked then. */
export function serveCrossMentions(self: FacetSelf): void {
	const named = <S extends { readonly session: string } & JsonValue>(
		type: MentionType<S>,
		words: (subject: S) => string,
	) =>
		mentionExpander(self, type, {
			ids: ({ session }) => [["session", session]],
			available: () => ({ kind: "readable" }),
			expand: async (subject) => ({
				kind: "expanded",
				attributes: [],
				content: [{ type: "text", text: words(subject) }],
			}),
		});
	for (const type of [AgentMention, CoordinatorMention])
		named(
			type,
			({ is }) =>
				`Another agent: ${WHOM[is]}. The message is for you; the name only says whom they mean. If you have to know something from that agent, message its session yourself, where you may.`,
		);
	mentionExpander(self, SpecialistMention, {
		ids: ({ project, id }) => [
			["project", project],
			["specialist", id],
		],
		available: () => ({ kind: "readable" }),
		expand: async () => ({
			kind: "expanded",
			attributes: [],
			content: [
				{
					type: "text",
					text: "A specialist, by its file's name, of the project whose id is given: maybe not yours. The message is for you; the name only says whom they mean. If its work is needed and it is your project's, give it to that specialist with your tool for that, where you have one.",
				},
			],
		}),
	});
	named(
		BackMention,
		() =>
			"The chat this message was written in: the person wrote it there, to you, and it is theirs as if typed here. Your final answer to it goes back there by itself, so don't send it there. You have not seen that chat; ask here for what is missing.",
	);
}
