// Messages to other agents on the sessions' own processes: what became of one, read from the record Pi Roam keeps of it; what
// the chat it was written in shows and its agent is told of it; and what an agent reads of a name in a message.
import {
	allow,
	type Context,
	constant,
	deny,
	epochNow,
	epochOf,
	type FacetHost,
	type FacetSelf,
	type JsonValue,
	type PiRoamPrincipal,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, inputAuthor, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import type { MentionType } from "@earendil-works/pi-roam/v1/mentions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { type OpenHarness, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import { ASK } from "../ask/contract.ts";
import { firstSentence } from "../shared/first-words.ts";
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
	type Looked,
	SHOWN_MAX,
} from "./at.ts";
import { crewPlugin } from "./plugin.ts";

/** How long a look waits for news, and between two glances at a message that isn't read yet, in ms. */
const LOOK_MS = 25_000;
const GLANCE_MS = 1_000;
/** How many entries before an answer are looked through for the others it answers. */
const LOOKED = 300;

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
				look: async ({ conversation, request, known }, context) => {
					return lookAt(await opened(context), conversation, request, known, context);
				},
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

async function lookAt(
	{ durable }: OpenHarness,
	conversation: ConversationKey,
	request: string,
	known: "queued" | "placed" | null,
	context: Context,
): Promise<Looked> {
	const found = await durable.conversation(conversationId(conversation), context);
	const record = await found?.commit((tx) => tx.submissionByRequest(found.id, request), context);
	const message = record && (await durable.submission(record.id, context));
	if (found === undefined || message === undefined) return { kind: "none" };
	for (const late = Date.now() + LOOK_MS; ; ) {
		const now = await message.status(context);
		if (now.type !== "input") return { kind: "none" };
		if (now.status === "queued" || now.status === "placed") {
			if (now.status !== known || Date.now() > late) return { kind: "open", step: now.status };
			// It ends early once the message is settled.
			await message.wait(withAbortSignal(AbortSignal.timeout(GLANCE_MS), context)).catch(() => {
				context.abortSignal?.throwIfAborted();
			});
			continue;
		}
		const ended = { kind: "ended", said: "", at: epochNow() } as const;
		if (now.status === "unanswered") {
			if (now.reason === "aborted") return { ...ended, end: "stopped" };
			return { ...ended, end: "failed", said: typeof now.detail === "string" ? now.detail.slice(0, 500) : "" };
		}
		const { items } = await found.entries(
			{ maxEntryId: now.answer, order: "descending" },
			LOOKED,
			undefined,
			context,
		);
		const [answer] = items;
		const said = answer?.model?.[0];
		if (answer?.id !== now.answer || said?.role !== "assistant") return { ...ended, end: "unclear" };
		const at = epochOf(said.timestamp);
		const asks = said.content.find((part) => part.type === "toolCall" && part.name === ASK);
		if (asks?.type === "toolCall")
			return { ...ended, end: "asks", said: firstSentence(String(asks.arguments.text ?? "")), at };
		// Its last words stood beside another call that ended the run: no answer.
		if (said.content.some(({ type }) => type === "toolCall")) return { ...ended, end: "unclear" };
		const text = said.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
		if (text.trim() === "") return { ...ended, end: "unclear" };
		return {
			...ended,
			end: "answered",
			said: text.slice(0, SHOWN_MAX).toWellFormed(),
			...(text.length > SHOWN_MAX && { cut: true }),
			...(isShared(items, now.entry) && { shared: true }),
			at,
		};
	}
}

/** Whether the run that ended with the first of `newestFirst` answered somebody else than the message at `mine` as well. */
function isShared(newestFirst: readonly EntryRecord[], mine: EntryRecord["id"]): boolean {
	for (const entry of newestFirst.slice(1)) {
		if (entry.id === mine) continue;
		const author = inputAuthor(entry);
		if (author?.kind === "person" || author?.kind === "agent") return true;
		const message = entry.model?.[0];
		// The answer before that run.
		if (message?.role === "assistant" && !message.content.some(({ type }) => type === "toolCall")) return false;
	}
	return false;
}

/** What an agent reads of a name in a message to it. The person typed the name; what the agent may do there is asked then. */
export function serveCrossMentions(self: FacetSelf): void {
	const named = <S extends { readonly session: string } & JsonValue>(type: MentionType<S>, words: string) =>
		mentionExpander(self, type, {
			ids: ({ session }) => [["session", session]],
			available: () => ({ kind: "readable" }),
			expand: async () => ({ kind: "expanded", attributes: [], content: [{ type: "text", text: words }] }),
		});
	for (const type of [AgentMention, CoordinatorMention])
		named(
			type,
			"Another agent: the @ultimate of a project or above all projects, or a branch's coordinator. The message is for you; the name only says whom they mean. If you have to know something from that agent, message its session yourself, where you may.",
		);
	named(
		BackMention,
		"The chat this message was written in: the person wrote it there, to you, and it is theirs as if typed here. Your final answer to it goes back there by itself, so don't send it there. You have not seen that chat; ask here for what is missing.",
	);
}
