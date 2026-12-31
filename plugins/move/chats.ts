// A project's conversations as a move file carries them: every live session's, its helpers' and threads' too, and what
// was kept of finished branches. Only those that everybody who may open the project may read now: on the new Pi the
// archive is open to everyone with a role in the project, so a Private chat, or one closed to some of them, stays here.
import {
	ArchivedList,
	type Ctx,
	callerKeyOf,
	isChordError,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { OwnerAccess, People, RolePersons, type ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { BranchStarter, KeptSteps, OpenSessions } from "../branches/contract.server.ts";
import { agentsOf, mainOf } from "../shared/agents.ts";
import { reads } from "../shared/closed.ts";
import { type Step, StepReader, titleOf } from "../shared/steps.ts";
import type { Conversation, Said } from "./file.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];

/** The most entries one read answers. */
const PAGE = 100;
/** How long a conversation may take to give all of its entries, in ms. */
const READ_MS = 120_000;
/** How long `ultimate.branches` may take to answer while it doesn't run, in ms. */
const READY = { readyTimeout: 2_000 };

/** A session's agent, as the steps name it after its session: the session's id says nothing on another Pi. */
const AGENT_OF = / \(agent of session [0-9a-f-]+\)$/;

/** `step` as the archive keeps it. */
function saidOf({ at, who, text, tool, args, result }: Step): Said {
	if (tool !== undefined) return { at, kind: "step", who: tool, text: args ?? "", output: result ?? "" };
	const said = (kind: Said["kind"], name = "") => ({ at, kind, who: name, text, output: "" });
	if (who === "agent") return said("agent");
	if (who.endsWith(" (person)")) return said("person", who.slice(0, -" (person)".length));
	if (who.endsWith(", to the people there")) return said("person", who.slice(0, -", to the people there".length));
	if (who === "answer to its question") return said("person", "Answer to a question");
	if (AGENT_OF.test(who)) return said("message", who.replace(AGENT_OF, ""));
	if (/^helper |\((the main conversation|a conversation of this session)\)$/.test(who)) return said("message", who);
	return said("note", who === "input" ? "" : who);
}

/** Everybody who may open `project` and is no owner, with the sessions each may open; owners may open all. */
async function readersOf(project: WorkspaceId, host: Host, root: Root) {
	const found: { person: PersonId; open: ReadonlySet<SessionId> }[] = [];
	for (const person of (await root.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value) {
		const callerKey = callerKeyOf({ kind: "person", person });
		if ((await root.get(OwnerAccess, { callerKey })).owner.value) continue;
		if (!(await opens(person, project, host, root))) continue;
		const open = new Set((await root.get(OpenSessions, { caller: callerKey })).sessions.value);
		found.push({ person, open });
	}
	return found;
}

/** Whether `person` has a role at `workspace`. */
export async function opens(person: PersonId, workspace: WorkspaceId, host: Host, root: Root): Promise<boolean> {
	const principal = { kind: "person", person, name: "" } as const;
	return host.root(
		async (as) => {
			try {
				return (await as.get(Workspace, { workspace })).info.value.present;
			} catch (error) {
				// Refused is the answer: they may not open it.
				if (isChordError(error, "forbidden")) return false;
				throw error;
			}
		},
		root,
		{ principal },
	);
}

/** Everybody who may open `project`, by name. */
export async function namesAt(project: WorkspaceId, host: Host, root: Root): Promise<string[]> {
	const people = await root.get(People, {});
	const names: string[] = [];
	for (const person of (await root.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value)
		if (await opens(person, project, host, root))
			names.push((await people.named({ person }, root))?.name || "somebody without a name");
	return names.sort();
}

/** The most bytes of one picture that goes along, and of all of them: an upload ends at 500 MB. */
const PICTURE = 5 * 1024 * 1024;
const PICTURES = 300 * 1024 * 1024;

/**
 * The pictures of the chats that go, base64, each once; those too large, or beyond what all may take, are counted.
 * Nothing masks a secret in a picture: the export says so.
 */
export class Pictures {
	readonly kept: { id: string; type: string; data: string }[] = [];
	left = 0;
	#bytes = 0;

	/** Keeps `bytes`; its id, `undefined` where it stays behind. */
	keep(type: string, bytes: Uint8Array): string | undefined {
		if (bytes.length > PICTURE || this.#bytes + bytes.length > PICTURES) {
			this.left++;
			return undefined;
		}
		this.#bytes += bytes.length;
		const id = String(this.kept.length + 1);
		this.kept.push({ id, type, data: Buffer.from(bytes).toString("base64") });
		return id;
	}
}

type ImagePart = { readonly type: "image"; readonly mimeType: string; readonly ref: unknown };
const isImage = (part: unknown): part is ImagePart =>
	typeof part === "object" && part !== null && (part as { type?: unknown }).type === "image" && "ref" in part;

/** Every entry of a live session's conversation, oldest first, as steps; its pictures, by entry, kept in `pictures`. */
async function entriesOf(session: SessionId, conversation: ConversationKey, pictures: Pictures, root: Root) {
	const reading = withAbortSignal(AbortSignal.timeout(READ_MS), root);
	const held = await root.get(AgentConversation, { session, conversation });
	const reader = new StepReader();
	const shown = new Map<number, string[]>();
	try {
		const feed = withTicks(held, "read")!;
		for (let after = 0, more = true; more; ) {
			const minEntry = (after + 1) as EntryRecord["id"];
			const page = await feed.entries({ minEntry, limit: PAGE, order: "ascending" }, reading);
			// The feed sends Durable's shapes as `unknown()`.
			const items = page.items as EntryRecord[];
			for (const entry of items) {
				reader.add(entry);
				for (const message of entry.model ?? [])
					for (const part of Array.isArray(message.content) ? message.content : [])
						if (isImage(part)) {
							const bytes = await feed.image(part.ref as Parameters<typeof feed.image>[0], reading);
							const id = pictures.keep(part.mimeType, bytes);
							if (id !== undefined) shown.set(entry.id, [...(shown.get(entry.id) ?? []), id]);
						}
			}
			after = items.at(-1)?.id ?? after;
			more = page.more && items.length > 0;
		}
		// Each picture stands where the steps say "[picture]", in order; one whose mark was cut off, with the last step at
		// or before its entry.
		const steps = reader.steps.map((step) => ({ step, pictures: [] as string[] }));
		const order = [...shown].flatMap(([entry, ids]) => ids.map((id) => ({ entry, id })));
		for (const each of steps)
			for (const _mark of `${each.step.text}\n${each.step.result ?? ""}`.matchAll(/\[picture\]/g)) {
				const next = order.shift();
				if (next !== undefined) each.pictures.push(next.id);
			}
		for (const { entry, id } of order) {
			const at = steps.findLastIndex(({ step }) => step.entry <= entry);
			if (at >= 0) steps[at]!.pictures.push(id);
		}
		return steps;
	} finally {
		held.release();
	}
}

/** The sessions below `workspace`, a session's own too, with their names. */
export async function sessionsBelow(
	workspace: WorkspaceId,
	root: Root,
): Promise<{ session: SessionId; name: string }[]> {
	const children = await (await root.get(Workspace, { workspace })).children.watch(root);
	await children.stop();
	const found: { session: SessionId; name: string }[] = [];
	for (const { workspace: child, kind, name, leaf } of children.value.rows) {
		if (kind === SessionWorkspace.name) found.push({ session: child as SessionId, name });
		if (!leaf) found.push(...(await sessionsBelow(child, root)));
	}
	return found;
}

/** The archived sessions below `project`, as its owner may list them. */
async function archivedBelow(project: WorkspaceId, owner: PersonId, host: Host, root: Root) {
	return host.root(
		async (as) => {
			// A screen of its own: the list's window is one per screen.
			const { list, more } = await as.get(ArchivedList, { workspace: project, screen: uuidv7() });
			const watch = await list.watch(as);
			try {
				let { rows, moreAfter } = watch.value;
				while (moreAfter) {
					await more(as);
					const had = rows.length;
					({ rows, moreAfter } = await until(list, (now) => now.rows.length > had || !now.moreAfter, as));
				}
				return rows.filter(({ kind }) => kind === SessionWorkspace.name);
			} finally {
				await watch.stop();
			}
		},
		root,
		{ principal: { kind: "person", person: owner, name: "" } },
	);
}

/**
 * Every conversation of `project` that may go, and what stays, a line each. `ultimate` is its @ultimate's session; `owner`
 * the owner who exports it, as whom the archived ones are listed.
 */
export async function chatsOf(
	project: WorkspaceId,
	ultimate: SessionId,
	owner: PersonId,
	host: Host,
	root: Root,
): Promise<{
	conversations: Conversation[];
	left: string[];
	sessions: { session: SessionId; name: string }[];
	pictures: Pictures;
}> {
	const readers = await readersOf(project, host, root);
	/** A live chat somebody who may open the project may not read, as Pi Roam lets them in on its agent. */
	const unread = async (session: SessionId) => {
		for (const { person } of readers) if (!(await reads(person, session, root))) return true;
		return false;
	};
	/** An archived one, as they could restore it. */
	const closed = (session: SessionId) => readers.some(({ open }) => !open.has(session));
	const conversations: Conversation[] = [];
	const sessions: { session: SessionId; name: string }[] = [];
	// Counted, never named: a session's name may be cut from its first message.
	const count = { private: 0, closed: 0, unkept: 0 };
	const pictures = new Pictures();
	const add = (title: string, label: string, steps: readonly { step: Step; pictures: string[] }[]) => {
		if (steps.length > 0)
			conversations.push({
				title: titleOf(title),
				label,
				said: steps.map(({ step, pictures: ids }) => ({
					...saidOf(step),
					...(ids.length > 0 && { pictures: ids }),
				})),
			});
	};
	/** A finished branch's kept copy has no pictures: they weren't kept. */
	const bare = (steps: readonly Step[]) => steps.map((step) => ({ step, pictures: [] }));
	for (const { session, name } of await sessionsBelow(project, root)) {
		const info = (await root.get(Workspace, { workspace: session })).info.value;
		if (!info.present) continue;
		if (info.private) {
			count.private++;
			continue;
		}
		if (await unread(session)) {
			count.closed++;
			continue;
		}
		sessions.push({ session, name });
		const agent = await agentsOf(session, root);
		const main = await mainOf(session, root);
		if (agent === undefined || main === undefined) continue;
		const branch = (await (await root.get(BranchStarter, { session }, READY)).read({}, root)) !== null;
		add(
			name,
			session === ultimate ? "@ultimate" : branch ? "Branch" : "Chat",
			await entriesOf(session, main, pictures, root),
		);
		const listed = new Map<ConversationKey, string>();
		for (const list of [agent.conversations, agent.archivedSubagents]) {
			const watched = await list.watch(root);
			await watched.stop();
			for (const { conversation, name: helper } of watched.value.rows) listed.set(conversation, helper);
		}
		listed.delete(main);
		for (const [conversation, helper] of listed)
			add(`${helper} in ${name}`, "Helper", await entriesOf(session, conversation, pictures, root));
	}
	const keeper = await root.get(KeptSteps, {}, READY);
	for (const { workspace, name } of await archivedBelow(project, owner, host, root)) {
		const session = workspace as SessionId;
		const kept = await keeper.read({ session }, root);
		if (kept === null) {
			count.unkept++;
			continue;
		}
		if (closed(session)) {
			count.closed++;
			continue;
		}
		add(name, "Finished branch", bare(kept.steps));
		for (const { name: helper, steps } of kept.helpers) add(`${helper} in ${name}`, "Helper", bare(steps));
	}
	const left = [
		...(count.private > 0 ? [`${count.private} Private chats`] : []),
		...(count.closed > 0 ? [`${count.closed} chats that somebody who may open the project may not read`] : []),
		...(count.unkept > 0
			? [
					`${count.unkept} archived sessions nobody kept a copy of: Pi Roam gives nobody an archived session, so restore one to take it`,
				]
			: []),
	];
	if (pictures.left > 0)
		left.push(`${pictures.left} pictures over 5 MB, or beyond the 300 MB that all pictures of a move may take`);
	return { conversations, left, sessions, pictures };
}
