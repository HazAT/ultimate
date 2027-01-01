// Every session of this Pi that stands stopped, for Ultimate above all projects, and telling chosen ones to go on, on the
// server. Which runs count as stopped is `../shared/stopped.ts`, as for a branch that stopped. Only in Ultimate's main
// conversation, in a run of owners alone (`checkOwnersRun`); telling also needs an owner's word in that run. It sees the
// sessions its agents may open, Private ones as far as that goes; the failure's text and the last words of one stand in its
// chat only where `read_chat` could read that chat there. What it tells a session comes from its agent, as a message would.
import {
	type Ctx,
	epochOf,
	type FacetHost,
	forbidden,
	idOf,
	invalid,
	isChordError,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	RolePlaces,
	type SessionId,
	sessionOf,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { ownWorker } from "../shared/admit.ts";
import { agentsOf, mainOf } from "../shared/agents.ts";
import { ignoring } from "../shared/errors.ts";
import { masked, StepReader, titleOf } from "../shared/steps.ts";
import { stopOf } from "../shared/stopped.ts";
import { nearest } from "../shared/things.ts";
import { globalAt } from "./global.ts";
import { Stuck, type StuckSession } from "./own.ts";
import { checkOwnersRun, type Deed, projectOf, sourceRefusal } from "./read.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];

/** The most characters of a failure's text and of the last words. */
const QUOTED = 300;
/** The newest entries read for the last words. */
const PAGE = 50;

const LISTS: Deed = {
	does: "lists stopped sessions",
	none: "no session is listed in this run: somebody who is no owner of this Pi had a hand in it, or can't be ruled out",
	instead: "List them",
};

const TELLS: Deed = {
	does: "tells stopped sessions to go on",
	none: "no session is told to go on in this run: somebody who is no owner of this Pi had a hand in it, or can't be ruled out",
	instead: "Tell them",
};

const NO_OWNER =
	"crew: no owner asked for this run (it answers an agent's message, a report or a schedule of nobody's), so nobody is told to go on. Tell the owner which sessions stand and why; do it in the run that answers their word";

export function serveStuck(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Stuck,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const checked = async (conversation: ConversationKey, task: number, deed: Deed, root: Root) => {
				if ((await globalAt(session, runtime.value.host, root)) === undefined)
					throw forbidden("crew: only Ultimate above all projects lists stopped sessions and tells them to go on");
				return checkOwnersRun({ session, conversation }, task, runtime.value, root, deed);
			};
			return {
				list: ({ conversation, task, project }, ctx) =>
					runtime.value.host.root(async (root) => {
						await checked(conversation, task, LISTS, root);
						const found = await stuckOf(session, project, runtime.value.host, root);
						const read = await Promise.all(found.map((each) => quoted(each, session, runtime.value.host, root)));
						// Who reads here, and whether one is Private, can have changed while they were read.
						return Promise.all(read.map((each) => quoted(each, session, runtime.value.host, root, false)));
					}, ctx),
				goOn: ({ conversation, task, sessions, cause, project, note }, ctx) =>
					runtime.value.host.root(async (root) => {
						if ((sessions === undefined) === (cause === undefined))
							throw invalid("args", "crew: name either `sessions` or a `cause`, not both");
						const owners = await checked(conversation, task, TELLS, root);
						if (owners.people.size === 0) throw forbidden(NO_OWNER);
						const found = await stuckOf(session, project, runtime.value.host, root);
						const chosen =
							sessions === undefined
								? found.filter(({ code }) => code === cause).map((each) => each.session)
								: [...new Set(sessions)];
						const went = [];
						for (const each of chosen) {
							const stuck = found.find((one) => one.session === each);
							// Looked at again right before: it may have gone on, or stopped anew, since the list.
							// One archived or removed meanwhile refuses to be read: it stands no more.
							const now =
								stuck &&
								(await stoppedNow(each, root).catch(
									ignoring((error) => isChordError(error, "forbidden") || isChordError(error, "gone")),
								));
							if (stuck === undefined || now?.code !== stuck.code || now.since !== stuck.since) {
								went.push({
									session: each,
									told: false,
									why: "it doesn't stand stopped now, or you may not open it",
								});
								continue;
							}
							const why = await sendAs(
								session,
								each,
								goOnText(stuck, note),
								`go-on:${each}:${stuck.since}`,
								runtime.value.host,
								root,
							);
							went.push({ session: each, told: why === "", why });
						}
						return went;
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
}

/** How `session` stands stopped now, by its main conversation's own row; none where it works or rests. */
async function stoppedNow(
	session: SessionId,
	root: Root,
): Promise<Pick<StuckSession, "code" | "reason" | "since" | "detail"> | undefined> {
	const main = await mainRow(session, root);
	const stopped = main && stopOf(main.run);
	if (main === undefined || stopped === undefined) return undefined;
	const since = epochOf(main.lastActivityAt);
	if (stopped.kind === "aborted") return { code: "stopped", reason: "its run was stopped by hand", since, detail: "" };
	const detail = main.run.kind === "failed" ? (main.run.detail ?? "") : "";
	return { code: stopped.code, reason: `its run failed: ${stopped.why}`, since, detail };
}

/**
 * Sends `message` to `to` as Pi Roam's agent to agent `send` of `global`'s agent does, under all its rules (its tools thing in
 * effect, its switches, the target's); `call` places it once. Empty when sent, else why not.
 */
function sendAs(
	global: SessionId,
	to: SessionId,
	message: string,
	call: string,
	host: Host,
	root: Root,
): Promise<string> {
	return host.root(
		async (as) => {
			const row = await nearest(global, MessagesKind.name, "", as);
			const thing = row && idOf(MessagesKind, row);
			const network = thing && withTicks(await as.get(MessagesKind.contract, { workspace: global, thing }), "use");
			if (network === undefined) return "your Agent to agent tools are not given here, so you can write to nobody";
			try {
				await network.send({ session: to, message, call }, as);
				return "";
			} catch (error) {
				if (!isChordError(error, "forbidden") && !isChordError(error, "invalid")) throw error;
				return error.message;
			}
		},
		root,
		{ principal: { kind: "worker", session: global } },
	);
}

/** What a session told to go on reads. */
const goOnText = ({ reason, since }: StuckSession, note: string) =>
	`Ultimate above all projects, in a run an owner of this Pi asked for: go on where you stopped. Your run ${reason.replace(/^its run /, "")}, at ${new Date(since).toISOString()}. Why it stopped and what changed since: ${note}`;

/** The sessions the agents of `global` may open that stand stopped, without what they said; in project `project` alone where given. */
export async function stuckOf(
	global: SessionId,
	project: string | undefined,
	host: Host,
	root: Root,
): Promise<StuckSession[]> {
	const sessions = await host.root(
		async (as) => {
			const { list } = await as.get(RolePlaces, {
				under: PI_WORKSPACE,
				kind: SessionWorkspace.name,
				containers: false,
				makes: "",
				activity: false,
			});
			const watch = await list.watch(as);
			await watch.stop();
			return new Map(watch.value.rows.map(({ workspace, name }) => [sessionOf(workspace), name]));
		},
		root,
		{ principal: { kind: "worker", session: global } },
	);
	sessions.delete(global);
	const facts = await (await root.get(Things, {})).factsOf({ rows: [...sessions.keys()] }, root);
	const wanted = project?.trim().toLowerCase();
	const found: StuckSession[] = [];
	for (const { row, summary } of facts) {
		const session = row as string as SessionId;
		const run = (summary as SessionSummary | undefined)?.run;
		if (run !== "failed" && run !== "stopped") continue;
		// The summary says what the main conversation does; its own row has the detail.
		const stopped = await stoppedNow(session, root);
		if (stopped === undefined) continue;
		const where = await projectOf(session, root);
		if (wanted !== undefined && wanted !== "" && where.toLowerCase() !== wanted) continue;
		found.push({
			session,
			title: titleOf(sessions.get(session) ?? ""),
			project: titleOf(where),
			...stopped,
			said: "",
			hidden: "",
		});
	}
	return found.sort((a, b) => a.since - b.since);
}

/**
 * `stuck` with the start of its failure's text and its agent's last words where they may stand in `reader`'s chat, read
 * anew with `read`; else without them, and `hidden` says why.
 */
export async function quoted(
	stuck: StuckSession,
	reader: SessionId,
	host: Host,
	root: Root,
	read = true,
): Promise<StuckSession> {
	const hidden = await sourceRefusal({ reader, shared: false, host }, { session: stuck.session }, root);
	if (hidden !== "") return { ...stuck, detail: "", said: "", hidden };
	if (!read) return stuck;
	return { ...stuck, detail: masked(stuck.detail, QUOTED), said: await lastSaid(stuck.session, root) };
}

/** The main conversation of `session` as its worker reported it last. */
async function mainRow(session: SessionId, root: Root) {
	const agent = await agentsOf(session, root);
	if (agent === undefined) return undefined;
	const listed = await agent.conversations.watch(root);
	await listed.stop();
	const main = agent.main.value;
	return listed.value.rows.find(({ conversation }) => conversation === main);
}

/** What the agent of `session` said last in its main conversation, cut; empty where it said nothing yet. */
async function lastSaid(session: SessionId, root: Root): Promise<string> {
	const conversation = await mainOf(session, root);
	if (conversation === undefined) return "";
	const held = await root.get(AgentConversation, { session, conversation });
	try {
		const feed = withTicks(held, "read")!;
		// Back a page at a time: a run of tool calls alone may fill the newest ones.
		for (let before = {}; ; ) {
			const page = await feed.entries({ ...before, limit: PAGE }, root);
			const entries = page.items as EntryRecord[];
			const reader = new StepReader();
			for (const entry of entries) reader.add(entry);
			const last = reader.steps.findLast(({ who, text }) => who === "agent" && text !== "");
			if (last !== undefined) return masked(last.text, QUOTED);
			const oldest = entries[0]?.id;
			if (!page.more || oldest === undefined) return "";
			before = { maxEntry: oldest - 1 };
		}
	} finally {
		held.release();
	}
}
