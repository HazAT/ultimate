// Other chats, read by a project's @ultimate or Ultimate above all projects, on the server: with tool calls, their arguments
// and results, cut and without what looks like a secret. Checked at each call: no non-owner of this Pi had a hand in the run
// (`ownersBehind`, `strangerBehind`); everybody who reads the reading chat may open the one read, as its answer stands there;
// a Private one only where owners alone read the reading chat and may open it. What a finished branch's archived session
// said and did comes from the copy `ultimate.branches` kept at its archiving.
import {
	type Ctx,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionSearch } from "@earendil-works/pi-roam/v1/search";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { GlobalNow, ultimateAt } from "../agent/contract.server.ts";
import { KeptSteps } from "../branches/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { agentsOf, mainOf } from "../shared/agents.ts";
import { isClosed, isOwnersAlone } from "../shared/closed.ts";
import { masked, pageOf, type Step, StepReader } from "../shared/steps.ts";
import type { Asking } from "./asker.ts";
import { type ChatHit, Reading } from "./own.ts";
import { ownersBehind } from "./owners.ts";
import { strangerBehind } from "./strangers.ts";

type Root = Ctx<PiRoamPrincipal>;
type Runtime = ServerRuntime;

/** About how many characters one read answers. */
const PART = 30_000;
/** The most a read goes on to bring a call's result along. */
const MOST = 3 * PART;
/** The most entries one read of a conversation's feed answers. */
const PAGE = 100;
/** How long a session may take to answer, in ms. */
const READ_MS = 60_000;
/** How long `ultimate.agent` may take to say which session is the global one, in ms, while it doesn't run. */
const READY = { readyTimeout: 2_000 };
/** The most characters of a search hit's words. */
const SNIPPET = 400;

const refused = (why: string) => forbidden(`crew: ${why}`);

const ASKING: Asking = {
	working: true,
	unseen: "crew: this call was not found in its conversation, so nobody can say whose wish it is; try it again",
	refused: (why) => refused(why),
};

const NOT_OWNERS =
	"no chat is read in this run: somebody who is no owner of this Pi had a hand in it, or can't be ruled out";

export function serveReading(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Reading,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				read: ({ conversation, task, of, in: wanted, after = 0 }, ctx) =>
					runtime.value.host.root(async (root) => {
						await checkRun({ session, conversation }, task, runtime.value, root);
						return readOf(session, of, wanted, after, runtime.value, root);
					}, ctx),
				search: ({ conversation, task, query, limit = 20 }, ctx) =>
					runtime.value.host.root(async (root) => {
						await checkRun({ session, conversation }, task, runtime.value, root);
						return searched(session, query, limit, runtime.value, root);
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
}

/** Refuses unless `mine` is the main conversation of a project's @ultimate or of Ultimate, in a run of owners alone. */
async function checkRun(
	mine: { readonly session: SessionId; readonly conversation: ConversationKey },
	task: number,
	runtime: Runtime,
	root: Root,
): Promise<void> {
	const global = await (await root.get(GlobalNow, {}, READY)).read({}, root);
	if (global?.session !== mine.session && (await ultimateAt(mine.session, runtime, root)) !== mine.session)
		throw refused("only a project's @ultimate and Ultimate above all projects read other chats");
	if ((await mainOf(mine.session, root)) !== mine.conversation)
		throw refused("only the main conversation reads other chats: ask in it, not in a helper or a thread");
	const owners = await ownersBehind(mine, task, ASKING, root);
	if (typeof owners === "string") throw refused(`${NOT_OWNERS}: ${owners}`);
	const from = await strangerBehind(mine, owners, runtime.host, root);
	if (from !== undefined)
		throw refused(
			`${NOT_OWNERS}, by way of ${from === mine.session ? "a helper, a to-do or a question here" : `the agent of session ${from}`}. Read it in a run that answers an owner's own message alone`,
		);
}

/**
 * Why what is said in `source` (a session, or where an archived one would come back) may not stand in `reader`'s chat;
 * empty: it may.
 */
async function sourceRefusal(reader: SessionId, source: WorkspaceId, runtime: Runtime, root: Root): Promise<string> {
	const info = (await root.get(Workspace, { workspace: source })).info.value;
	if (info.present && info.private) {
		if (!(await isOwnersAlone(reader, runtime.host, root)))
			return "that chat is Private: it is read only where owners of this Pi alone read this chat, and here others do too";
		if (!(await isOwnersAlone(source, runtime.host, root)))
			return "that chat is Private and somebody who is no owner of this Pi may open it, so it is theirs and not read";
		return "";
	}
	if (await isClosed({ session: source as SessionId, project: reader }, runtime.host, root))
		return "somebody who reads this chat may not open that one, so nothing of it may stand here. Ask an owner to give them a role there, or to read it themselves";
	return "";
}

/** Refuses where `source`'s words may not stand in `reader`'s chat. */
async function checkSource(reader: SessionId, source: WorkspaceId, runtime: Runtime, root: Root): Promise<void> {
	const why = await sourceRefusal(reader, source, runtime, root);
	if (why !== "") throw refused(why);
}

/** A part of session `of`'s conversation `wanted` after entry `after`, for `reader`. */
async function readOf(
	reader: SessionId,
	of: SessionId,
	wanted: ConversationKey | undefined,
	after: number,
	runtime: Runtime,
	root: Root,
) {
	const [state] = await (await root.get(Things, {})).archivedOf({ workspaces: [of] }, root);
	if (state === undefined) throw invalid("args", `crew: there is no session ${of}, or it was deleted`);
	if (state.archived) {
		const kept = await (await root.get(KeptSteps, {}, READY)).read({ session: of }, root);
		if (kept === null)
			throw refused(
				"that session is archived, and Pi Roam gives nobody an archived session. Only a finished branch's chat is kept at its archiving, and nothing of this one counts now. While a person has it restored, you can read it",
			);
		await checkSource(reader, kept.place, runtime, root);
		const { steps, next } = pageOf(kept.steps.map(again), after, PART);
		await checkSource(reader, kept.place, runtime, root);
		const conversation = "main" as ConversationKey;
		return {
			session: of,
			title: "",
			project: await projectOf(kept.place, root),
			conversation,
			conversations: [],
			archived: true,
			steps,
			...(next !== undefined && { next }),
		};
	}
	await checkSource(reader, of, runtime, root);
	const agent = await agentsOf(of, root);
	const main = agent?.main.value ?? undefined;
	if (agent === undefined || main === undefined) throw invalid("args", `crew: session ${of} has no agent to read`);
	const listed = await agent.conversations.watch(root);
	await listed.stop();
	const conversations = listed.value.rows.map(({ conversation, name }) => ({
		conversation,
		name: conversation === main ? "main" : name,
	}));
	const conversation = wanted ?? main;
	if (!conversations.some((each) => each.conversation === conversation))
		throw invalid("args", `crew: session ${of} has no conversation ${conversation}; \`conversations\` names them`);
	const { steps, next } = await stepsIn(of, conversation, after, root);
	// Who reads here, and whether that one is Private, can have changed meanwhile.
	await checkSource(reader, of, runtime, root);
	const info = (await root.get(Workspace, { workspace: of })).info.value;
	return {
		session: of,
		title: info.name,
		project: await projectOf(of, root),
		conversation,
		conversations,
		archived: false,
		steps,
		...(next !== undefined && { next }),
	};
}

/** Masked anew: what was kept may be older than a pattern. */
const again = (step: Step): Step => ({
	...step,
	text: masked(step.text, step.text.length),
	...(step.args !== undefined && { args: masked(step.args, step.args.length) }),
	...(step.result !== undefined && { result: masked(step.result, step.result.length) }),
});

/** The steps of a live conversation after entry `after`, about `PART` characters; a call's result comes along. */
async function stepsIn(
	session: SessionId,
	conversation: ConversationKey,
	after: number,
	root: Root,
): Promise<{ steps: Step[]; next?: number }> {
	const reading = withAbortSignal(AbortSignal.timeout(READ_MS), root);
	const held = await root.get(AgentConversation, { session, conversation });
	const reader = new StepReader();
	try {
		const feed = withTicks(held, "read")!;
		let last = after;
		for (let more = true; more; ) {
			const minEntry = (last + 1) as EntryRecord["id"];
			const page = await feed.entries({ minEntry, limit: PAGE, order: "ascending" }, reading);
			// The feed sends Durable's shapes as `unknown()`.
			const items = page.items as EntryRecord[];
			for (const [at, entry] of items.entries()) {
				reader.add(entry);
				last = entry.id;
				const isLast = at === items.length - 1 && !page.more;
				if (!isLast && ((reader.size > PART && !reader.waits) || reader.size > MOST))
					return { steps: reader.steps, next: last };
			}
			more = page.more && items.length > 0;
		}
		return { steps: reader.steps };
	} finally {
		held.release();
	}
}

/** What a search of `query` finds for `reader`: live chats by Pi Roam's search, then finished branches' kept steps. */
async function searched(
	reader: SessionId,
	query: string,
	limit: number,
	runtime: Runtime,
	root: Root,
): Promise<ChatHit[]> {
	const verdicts = new Map<WorkspaceId, Promise<boolean>>();
	const may = (source: WorkspaceId) => {
		if (!verdicts.has(source))
			verdicts.set(
				source,
				sourceRefusal(reader, source, runtime, root).then((why) => why === ""),
			);
		return verdicts.get(source)!;
	};
	// Pi Roam's search answers people alone: asked as the machine's owner, whom nothing is hidden from, and sifted here.
	const person = await (await root.get(Things, {})).owner({}, root);
	const live = await runtime.host.root(
		async (as) => (await as.get(SessionSearch, {})).search({ query, limit: 100 }, as),
		root,
		{ principal: { kind: "person", person, name: "" } },
	);
	const hits: { hit: ChatHit; source: WorkspaceId }[] = [];
	for (const hit of live) {
		if (hits.length >= limit) break;
		if (!(await may(hit.session))) continue;
		hits.push({
			source: hit.session,
			hit: {
				session: hit.session,
				title: hit.place.title,
				project: hit.place.path.find(({ kind }) => kind === Project.name)?.name ?? "",
				conversation: hit.conversation,
				entry: hit.entry,
				who: hit.role === "user" ? "input" : "agent",
				snippet: masked(hit.snippet, SNIPPET),
				archived: false,
			},
		});
	}
	const words = query.split(/\s+/).filter((word) => word !== "");
	if (hits.length < limit && words.length > 0) {
		const kept = await (await root.get(KeptSteps, {}, READY)).find({ words, limit: 100 }, root);
		const projects = new Map<WorkspaceId, string>();
		for (const { session, place, step } of kept) {
			if (hits.length >= limit) break;
			if (!(await may(place))) continue;
			if (!projects.has(place)) projects.set(place, await projectOf(place, root));
			const text = [step.text, step.tool && `${step.tool}: ${step.args ?? ""}`, step.result]
				.filter(Boolean)
				.join("\n");
			hits.push({
				source: place,
				hit: {
					session,
					title: "",
					project: projects.get(place)!,
					conversation: "main",
					entry: step.entry,
					who: step.who,
					snippet: masked(near(text, words[0]!), SNIPPET),
					archived: true,
				},
			});
		}
	}
	// Who reads here can have changed meanwhile.
	verdicts.clear();
	const left: ChatHit[] = [];
	for (const { hit, source } of hits) if (await may(source)) left.push(hit);
	return left;
}

/** The part of `text` around the first `word`. */
function near(text: string, word: string): string {
	const at = Math.max(0, text.toLowerCase().indexOf(word.toLowerCase()) - SNIPPET / 3);
	return `${at > 0 ? "…" : ""}${text.slice(at, at + SNIPPET)}`;
}

/** The name of the project `workspace` is in; empty for none. */
async function projectOf(workspace: WorkspaceId, root: Root): Promise<string> {
	for (let at: WorkspaceId | null = workspace; at !== null; ) {
		const place: Reference<typeof Workspace> = await root.get(Workspace, { workspace: at });
		const info = await until(place.info, () => true, root);
		if (info.kind === Project.name) return info.name;
		at = info.parent;
	}
	return "";
}
