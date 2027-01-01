// Other chats, read by a project's @ultimate, Ultimate above all projects or a side chat beside it, on the server: with tool calls, their arguments
// and results, cut and without what looks like a secret. Checked at each call: no non-owner of this Pi had a hand in the run
// (`ownersBehind`, `strangerBehind`); everybody who reads the reading chat may open the one read, as its answer stands there;
// a Private one only where owners alone read the reading chat and may open it, and never for words that go on into another
// session (`shared`), as that one's readers are not known when it is read; with `shared`, also everybody who may open the
// reading chat's project, where a session made for those words stands, may read the one read. What a finished branch's archived session
// said and did comes from the copy `ultimate.branches` kept at its archiving, its helpers' and threads' too. A session's helpers
// that finished are archived by Pi Roam, kept apart from its other conversations, and read all the same. Where a project's
// @ultimate is refused and Ultimate above all projects may read it, the refusal says so.
import {
	type Ctx,
	type FacetHost,
	forbidden,
	invalid,
	type PersonId,
	PI_WORKSPACE,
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
import { RolePersons, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { GlobalNow, ultimateAt } from "../agent/contract.server.ts";
import { KeptSteps } from "../branches/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { agentsOf, mainOf } from "../shared/agents.ts";
import { isClosed, othersOpen, reads } from "../shared/closed.ts";
import { masked, pageOf, type Step, StepReader, titleOf } from "../shared/steps.ts";
import type { Asking } from "./asker.ts";
import { isBesideGlobal } from "./global.ts";
import { type ChatHit, Reading } from "./own.ts";
import { isOwner, type Owners, ownersBehind } from "./owners.ts";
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
				read: ({ conversation, task, of, in: wanted, after = 0, shared = false }, ctx) =>
					runtime.value.host.root(async (root) => {
						const again = await checkRun({ session, conversation }, task, runtime.value, root);
						const found = await readOf(
							{ reader: session, shared, host: runtime.value.host },
							of,
							wanted,
							after,
							root,
						);
						await again();
						return found;
					}, ctx),
				search: ({ conversation, task, query, limit = 20 }, ctx) =>
					runtime.value.host.root(async (root) => {
						const again = await checkRun({ session, conversation }, task, runtime.value, root);
						const found = await searched(session, query, limit, runtime.value, root);
						await again();
						return found;
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
}

const NOT_READER =
	"only a project's @ultimate, Ultimate above all projects and a side chat beside it that owners alone read read other chats. Tell the people here what you wanted to read";

/**
 * Refuses unless `mine` is the main conversation of a project's @ultimate, of Ultimate or of a side chat beside Ultimate that
 * owners alone read now, in a run of owners alone. Answers what to look at again before anything read goes back: a side chat
 * may be shared or moved meanwhile.
 */
async function checkRun(
	mine: { readonly session: SessionId; readonly conversation: ConversationKey },
	task: number,
	runtime: Runtime,
	root: Root,
): Promise<() => Promise<void>> {
	const global = await (await root.get(GlobalNow, {}, READY)).read({}, root);
	const isUltimate =
		global?.session === mine.session || (await ultimateAt(mine.session, runtime, root)) === mine.session;
	const beside = async () => {
		if (!(await isBesideGlobal(mine.session, root))) throw refused(NOT_READER);
	};
	if (!isUltimate) await beside();
	await checkOwnersRun(mine, task, runtime, root);
	return isUltimate ? async () => {} : beside;
}

/** What `checkOwnersRun` says is refused: reading other chats, or another deed. */
export type Deed = { readonly does: string; readonly none: string; readonly instead: string };

const READS: Deed = { does: "reads other chats", none: NOT_OWNERS, instead: "Read it" };

/** Refuses unless `mine` is its session's main conversation, in a run of owners alone. */
export async function checkOwnersRun(
	mine: { readonly session: SessionId; readonly conversation: ConversationKey },
	task: number,
	runtime: Runtime,
	root: Root,
	{ does, none, instead }: Deed = READS,
): Promise<Owners> {
	if ((await mainOf(mine.session, root)) !== mine.conversation)
		throw refused(`only the main conversation ${does}: ask in it, not in a helper or a thread`);
	const owners = await ownersBehind(mine, task, ASKING, root);
	if (typeof owners === "string") throw refused(`${none}: ${owners}`);
	const from = await strangerBehind(mine, owners, runtime.host, root);
	if (from !== undefined)
		throw refused(
			`${none}, by way of ${from === mine.session ? "a helper, a to-do or a question here" : `the agent of session ${from}`}. ${instead} in a run that answers an owner's own message alone`,
		);
	return owners;
}

/** Everybody with a role on this Pi who may read the chats of `session` now, and whether each is an owner. */
async function readersOf(session: SessionId, root: Root): Promise<{ person: PersonId; owner: boolean }[]> {
	const found: { person: PersonId; owner: boolean }[] = [];
	for (const person of (await root.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value)
		if (await reads(person, session, root)) found.push({ person, owner: await isOwner(person, root) });
	return found;
}

/** What a session read stands in: a live one, or where an archived one's kept copy would come back. */
type Source = { readonly session: SessionId } | { readonly place: WorkspaceId };

/** Who reads: `reader`'s chat, and with `shared` also a session others may read, where what is read goes on. */
export type Reader = { readonly reader: SessionId; readonly shared: boolean; readonly host: Runtime["host"] };

/** Why what is said in `source` may not stand in `reader`'s chat; empty: it may. */
export async function sourceRefusal({ reader, shared, host }: Reader, source: Source, root: Root): Promise<string> {
	const here = await readersOf(reader, root);
	if ("place" in source) {
		// Who was let into the archived session alone, or kept out of it, nobody can ask: owners may open it all the same.
		if (here.some(({ owner }) => !owner)) return KEPT_FOR_OWNERS;
		const project = shared ? await projectOfReader(reader, root) : null;
		if (project && (await othersOpen(project, host, root))) return KEPT_ONWARD;
		return "";
	}
	const info = (await root.get(Workspace, { workspace: source.session })).info.value;
	if (!info.present) return "that session can't be read now: it is archived or gone";
	if (info.private) {
		if (shared) return PRIVATE_ONWARD;
		if (here.some(({ owner }) => !owner))
			return "that chat is Private: it is read only where owners of this Pi alone read this chat, and here others do too";
		if ((await readersOf(source.session, root)).some(({ owner }) => !owner))
			return "that chat is Private and somebody who is no owner of this Pi may read it, so it is theirs and not read";
		return "";
	}
	for (const { person } of here) if (!(await reads(person, source.session, root))) return CLOSED;
	// A session made for what is read goes on there, and everybody who may open its project reads it.
	const project = shared ? await projectOfReader(reader, root) : null;
	if (project && (await isClosed({ session: source.session, project }, host, root))) return CLOSED_ONWARD;
	return "";
}

const KEPT_FOR_OWNERS =
	"that session is archived, and what was kept of it is read only where owners of this Pi alone read this chat: nobody can tell any more who else could open it";

const PRIVATE_ONWARD =
	"that chat is Private, and what is read here for `shared` goes on into a session others may read: nothing of it goes there";

const CLOSED =
	"somebody who reads this chat may not read that one, so nothing of it may stand here. Ask an owner to give them a role there, or to read it themselves";

/** Where a session made for what `reader` reads with `shared` stands: its project. */
const projectOfReader = async (reader: SessionId, root: Root) =>
	(await root.get(Workspace, { workspace: reader })).info.value.parent;

const KEPT_ONWARD =
	"that session is archived, and what is read here for `shared` goes on into a session that somebody who is no owner of this Pi may open: nobody can tell any more whether they could read it.";

const CLOSED_ONWARD =
	"somebody who may open this project may not read that chat, and what is read here for `shared` goes on into a session they may read: nothing of it goes there";

/**
 * Refuses where `source`'s words may not stand in `reader`'s chat, and names Ultimate above all projects where it may read
 * them; where others than owners read here, only that it may: whether it may tells something of who may open `source`.
 */
async function checkSource(reader: Reader, source: Source, root: Root): Promise<void> {
	const why = await sourceRefusal(reader, source, root);
	if (why === "") return;
	const global = (await (await root.get(GlobalNow, {}, READY)).read({}, root))?.session;
	if (global === undefined || global === reader.reader) throw refused(why);
	const owners = (await readersOf(reader.reader, root)).every(({ owner }) => owner);
	if (!owners) throw refused(`${why.replace(/\.$/, "")}. ${MAYBE_ABOVE}`);
	const above = (await sourceRefusal({ ...reader, reader: global, shared: false }, source, root)) === "";
	throw refused(above ? `${why.replace(/\.$/, "")}. ${ABOVE}` : why);
}

const ABOVE =
	"Ultimate above all projects may read it in its own chat: ask it with `report`, or pass a person's words on to it with `pass_on`";

const MAYBE_ABOVE =
	"Ultimate above all projects reads in its own chat, which owners alone read, and may be able to: ask it with `report`, or pass a person's words on to it with `pass_on`";

/** A part of session `of`'s conversation `wanted` after entry `after`, for `reader`. */
async function readOf(reader: Reader, of: SessionId, wanted: ConversationKey | undefined, after: number, root: Root) {
	const [state] = await (await root.get(Things, {})).archivedOf({ workspaces: [of] }, root);
	if (state === undefined) throw invalid("args", `crew: there is no session ${of}, or it was deleted`);
	if (state.archived) {
		const keeper = await root.get(KeptSteps, {}, READY);
		const kept = await keeper.read({ session: of }, root);
		if (kept === null) throw refused(UNKEPT);
		await checkSource(reader, { place: kept.place }, root);
		const helper = kept.helpers.find(({ conversation }) => conversation === wanted);
		if (wanted !== undefined && helper === undefined)
			throw invalid(
				"args",
				`crew: the copy kept of session ${of} has no conversation ${wanted}; \`conversations\` names them`,
			);
		const { steps, next } = pageOf((helper ?? kept).steps.map(again), after, PART);
		// Restored, archived again or deleted meanwhile, or who reads here changed.
		if ((await keeper.place({ session: of }, root)) !== kept.place) throw refused(UNKEPT);
		await checkSource(reader, { place: kept.place }, root);
		return {
			session: of,
			title: "",
			project: titleOf(await projectOf(kept.place, root)),
			conversation: helper?.conversation ?? "",
			conversations: kept.helpers.map(({ conversation, name }) => ({
				conversation: conversation as ConversationKey,
				name: titleOf(name),
			})),
			archived: true,
			steps,
			...(next !== undefined && { next }),
		};
	}
	await checkSource(reader, { session: of }, root);
	const agent = await agentsOf(of, root);
	const main = agent?.main.value ?? undefined;
	if (agent === undefined || main === undefined) throw invalid("args", `crew: session ${of} has no agent to read`);
	// By key: a helper that finished between the two looks is in both, the later one counts. Followed only while watched.
	const listed = new Map<ConversationKey, { conversation: ConversationKey; name: string; archived?: boolean }>();
	for (const [list, archived] of [
		[agent.conversations, false],
		[agent.archivedSubagents, true],
	] as const) {
		const watched = await list.watch(root);
		await watched.stop();
		for (const { conversation, name } of watched.value.rows)
			listed.set(conversation, {
				conversation,
				name: conversation === main ? "main" : titleOf(name),
				...(archived && { archived }),
			});
	}
	const conversations = [...listed.values()];
	const conversation = wanted ?? main;
	if (!conversations.some((each) => each.conversation === conversation))
		throw invalid("args", `crew: session ${of} has no conversation ${conversation}; \`conversations\` names them`);
	const { steps, next } = await stepsIn(of, conversation, after, root);
	// Who reads here, and whether that one is Private, can have changed meanwhile.
	await checkSource(reader, { session: of }, root);
	const info = (await root.get(Workspace, { workspace: of })).info.value;
	return {
		session: of,
		title: titleOf(info.name),
		project: titleOf(await projectOf(of, root)),
		conversation,
		conversations,
		archived: false,
		steps,
		...(next !== undefined && { next }),
	};
}

const UNKEPT =
	"that session is archived, and Pi Roam gives nobody an archived session. Only a finished branch's chat is kept at its archiving, and nothing of this one counts now. While a person has it restored, you can read it";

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
	const verdicts = new Map<string, Promise<boolean>>();
	const may = (source: Source) => {
		const key = "place" in source ? `place ${source.place}` : source.session;
		if (!verdicts.has(key))
			verdicts.set(
				key,
				sourceRefusal({ reader, shared: false, host: runtime.host }, source, root).then((why) => why === ""),
			);
		return verdicts.get(key)!;
	};
	const words = query.split(/\s+/).filter((word) => word !== "");
	// Pi Roam's search answers people alone: asked as the machine's owner, whom nothing is hidden from, and sifted here.
	const person = await (await root.get(Things, {})).owner({}, root);
	const live = await runtime.host.root(
		async (as) => (await as.get(SessionSearch, {})).search({ query, limit: 100 }, as),
		root,
		{ principal: { kind: "person", person, name: "" } },
	);
	const hits: { hit: ChatHit; source: Source }[] = [];
	for (const hit of live) {
		if (hits.length >= limit) break;
		if (!(await may({ session: hit.session }))) continue;
		// Its snippet is cut before anything is masked: the words around it come from the entry itself.
		const steps = await stepsAt(hit.session, hit.conversation, hit.entry, root);
		if (steps.length === 0) continue;
		hits.push({
			source: { session: hit.session },
			hit: {
				session: hit.session,
				title: titleOf(hit.place.title),
				project: titleOf(hit.place.path.find(({ kind }) => kind === Project.name)?.name ?? ""),
				conversation: hit.conversation,
				entry: hit.entry,
				who: steps[0]!.who,
				snippet: near(steps.map(textOf).join("\n"), words),
				archived: false,
			},
		});
	}
	if (hits.length < limit && words.length > 0) {
		const keeper = await root.get(KeptSteps, {}, READY);
		const kept = await keeper.find({ words, limit: 100 }, root);
		const projects = new Map<WorkspaceId, string>();
		for (const { session, place, conversation, step } of kept) {
			if (hits.length >= limit) break;
			if (!(await may({ place }))) continue;
			if (!projects.has(place)) projects.set(place, titleOf(await projectOf(place, root)));
			hits.push({
				source: { place },
				hit: {
					session,
					title: "",
					project: projects.get(place)!,
					conversation,
					entry: step.entry,
					who: step.who,
					snippet: near(textOf(again(step)), words),
					archived: true,
				},
			});
		}
		// Restored, archived again or deleted meanwhile.
		const places = new Map<SessionId, WorkspaceId | null>();
		for (const { hit } of hits)
			if (hit.archived && !places.has(hit.session))
				places.set(hit.session, await keeper.place({ session: hit.session }, root));
		for (let at = hits.length - 1; at >= 0; at--) {
			const { hit, source } = hits[at]!;
			if (hit.archived && "place" in source && places.get(hit.session) !== source.place) hits.splice(at, 1);
		}
	}
	// Who reads here can have changed meanwhile.
	verdicts.clear();
	const left: ChatHit[] = [];
	for (const { hit, source } of hits) if (await may(source)) left.push(hit);
	return left;
}

/** The steps of entry `entry` alone: the words of a call's result come without its call. */
async function stepsAt(session: SessionId, conversation: ConversationKey, entry: number, root: Root): Promise<Step[]> {
	const held = await root.get(AgentConversation, { session, conversation });
	try {
		const minEntry = entry as EntryRecord["id"];
		const page = await withTicks(held, "read")!.entries({ minEntry, limit: 1, order: "ascending" }, root);
		const reader = new StepReader();
		for (const each of page.items as EntryRecord[]) if (each.id === entry) reader.add(each);
		return reader.steps;
	} finally {
		held.release();
	}
}

const textOf = (step: Step) =>
	[step.text, step.tool && `${step.tool}: ${step.args ?? ""}`, step.result].filter(Boolean).join("\n");

/** The part of `text`, masked already, around the first of `words` in it. */
function near(text: string, words: readonly string[]): string {
	const lower = text.toLowerCase();
	const found = words.map((word) => lower.indexOf(word.toLowerCase())).find((at) => at >= 0) ?? 0;
	const at = Math.max(0, found - SNIPPET / 3);
	return `${at > 0 ? "…" : ""}${text.slice(at, at + SNIPPET)}${at + SNIPPET < text.length ? "…" : ""}`;
}

/** The name of the project `workspace` is in; empty for none, as above all projects. */
export async function projectOf(workspace: WorkspaceId, root: Root): Promise<string> {
	for (let at: WorkspaceId | null = workspace; at !== null; ) {
		const place: Reference<typeof Workspace> = await root.get(Workspace, { workspace: at });
		const info = await until(place.info, () => true, root);
		if (info.kind === Project.name) return info.name;
		at = info.parent;
	}
	return "";
}
