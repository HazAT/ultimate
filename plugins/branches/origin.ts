// Where a branch comes from: what the run that called `start` answered, read by the server from that conversation as Pi
// Roam recorded it (`../shared/asked.ts`). Nothing here comes from the agent but the call to look up, so a person is named
// only for words that are theirs: typed, an answer of theirs, or passed on by the server.
import {
	agentTool,
	CompactionEntry,
	type Ctx,
	type EpochMs,
	type JsonObject,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	drawnInput,
	INPUT_ENTRY,
	inputAuthor,
	inputChat,
} from "@earendil-works/pi-roam/v1/harness";
import { People } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { type PassedData, PassedEntry } from "../agent/contract.ts";
import { AnswerEntry, ASK, ClosedEntry } from "../ask/contract.ts";
import { mainOf } from "../shared/agents.ts";
import { answeredBy, replyOf } from "../shared/asked.ts";
import { REPLY } from "../shared/settled.ts";
import { ThreadNote, ThreadStart } from "../threads/contract.ts";
import { RepositoryKind, type WhoInput } from "./contract.ts";
import type { BranchNews } from "./news.ts";
import { refused } from "./own.ts";
import { branchesPlugin } from "./plugin.ts";

/** The plugin whose messages are automations' (`ultimate.automations`, which this one may not import), and what they hold here. */
const AUTOMATIONS = "ultimate.automations";
type Fired = { readonly automation?: string; readonly name?: string; readonly person?: PersonId | null };

const ASKING = {
	// Only this tool's call: no other run of the session can be named for it.
	tool: agentTool(RepositoryKind.name, "start"),
	unseen: "the call to start was not found in its conversation",
	refused: (why: string) => refused(why),
};

/** What the run of tool call `call` in `conversation` of `session` answered, oldest first. */
export async function whoOf(
	session: SessionId,
	conversation: ConversationKey,
	call: number,
	root: Ctx<PiRoamPrincipal>,
): Promise<WhoInput[]> {
	const at = { session, conversation };
	const { entries } = await answeredBy(at, call, ASKING, { skipped: [ThreadStart.kind], ask: ASK }, root);
	const found: WhoInput[] = [];
	for (const entry of entries.toReversed()) {
		const input = await inputOf(entry, root);
		if (input !== undefined) found.push(input);
	}
	return found;
}

const QUIET = [ClosedEntry.kind, ThreadNote.kind];

async function inputOf(entry: EntryRecord, root: Ctx<PiRoamPrincipal>): Promise<WhoInput | undefined> {
	// Pi Roam's summary of what came before is no input, nor is what asks for nothing.
	if (!entry.model?.some(({ role }) => role === "user") || entry.kind === CompactionEntry.kind) return undefined;
	if (QUIET.includes(entry.kind)) return undefined;
	const at = (entry.model[0]?.timestamp ?? 0) as EpochMs;
	const none = { person: "", name: "", session: "", what: "", at };
	if (entry.kind === REPLY) {
		// A question closed without an answer asks for nothing.
		if ((entry.data as { status?: string } | undefined)?.status !== "resolved") return undefined;
		const reply = await replyOf(entry.data as JsonObject, root);
		// Nobody, or several: no one person's answer.
		if (reply === undefined) return { ...none, kind: "answer" };
		return { ...none, kind: "answer", person: reply.person, name: await nameOf(reply.person, root) };
	}
	if (entry.kind === PassedEntry.kind) {
		// Only server code writes it, so its data is the record.
		const { person, name, from } = drawnInput(entry)?.data as unknown as PassedData;
		return { ...none, kind: "passed", person, name, session: from };
	}
	const author = inputAuthor(entry);
	switch (author?.kind) {
		case "person": {
			const kind = entry.kind === INPUT_ENTRY ? "typed" : entry.kind === AnswerEntry.kind ? "answer" : "other";
			// What people said to each other came along: whose it was, nothing says, so it is named apart.
			const chat = kind === "typed" && inputChat(entry) !== undefined ? "chat" : "";
			return { ...none, kind, person: author.person, name: author.name, what: chat };
		}
		case "agent":
			return { ...none, kind: "agent", session: author.session };
		case "plugin": {
			const data = drawnInput(entry)?.data as unknown;
			if (author.plugin === branchesPlugin.name) {
				const news = data as BranchNews;
				if (news.kind === "task") return { ...none, kind: "brief" };
				const session = "session" in news ? news.session : "";
				if (session === "") return { ...none, kind: "report", what: author.name };
				return { ...none, kind: "branch", session, what: news.kind };
			}
			// Also what no fire's data comes with, as why a look fails: it is the automations' all the same.
			if (author.plugin === AUTOMATIONS) {
				const { name = "", person = null } = (data ?? {}) as Fired;
				const whose = person === null ? {} : { person, name: await nameOf(person, root) };
				return { ...none, kind: "automation", what: name, ...whose };
			}
			return { ...none, kind: "report", what: author.name };
		}
		case "subagent":
		case "conversation":
			return { ...none, kind: "report", what: author.name };
		default:
			return undefined;
	}
}

/**
 * Everybody whose words stand in `session`'s main conversation, typed, answered, passed on or behind an automation; `null`
 * where one input's person can't be told (an answer of several, one that can't be read).
 */
export async function peopleIn(session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<Set<string> | null> {
	const conversation = await mainOf(session, root);
	const feed = conversation && withTicks(await root.get(AgentConversation, { session, conversation }), "read");
	if (!feed) return null;
	const people = new Set<string>();
	for (let minEntry = 1 as EntryRecord["id"]; ; ) {
		const page = await feed.entries({ minEntry, order: "ascending", limit: 100 }, root);
		const entries = page.items as EntryRecord[];
		for (const entry of entries) {
			const input = await inputOf(entry, root);
			if (input === undefined) continue;
			if (input.kind === "answer" && input.person === "") return null;
			if (input.person !== "") people.add(input.person);
		}
		const last = entries.at(-1)?.id;
		if (!page.more || last === undefined) return people;
		minEntry = (last + 1) as EntryRecord["id"];
	}
}

const nameOf = async (person: PersonId, root: Ctx<PiRoamPrincipal>) =>
	(await (await root.get(People, {})).named({ person }, root))?.name ?? "";
