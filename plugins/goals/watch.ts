// What holds an open goal up, as the watchdog finds it: @ultimate and its coordinators at rest, branches stopped or
// refused, cards that wait for people. Read on the server, each time anew; what was told already is the store's to know.
import { type Ctx, epochNow, type PiRoamPrincipal, type SessionId, SessionRequests } from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { AskRequest } from "../ask/contract.ts";
import { Coordinators } from "../branches/contract.server.ts";
import { agentsOf } from "../shared/agents.ts";
import { everyReader, isPrivate } from "../shared/closed.ts";
import { INBOX_ONLY, TO_READ } from "../shared/questions.ts";
import { Proposal } from "./contract.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];

/** How long something may rest, or a card wait, before it counts. */
export const QUIET_MS = 30 * 60_000;

/**
 * One thing that holds the goal up. `key` stays the same while it lasts, so it is told once; `people`: it waits for a
 * person, not for @ultimate.
 */
export type Finding = { readonly key: string; readonly text: string; readonly people: boolean };

/** What a request waits for, in words, by its type; the other plugins' by name, as only their contracts may be imported. */
const KINDS: Readonly<Record<string, string>> = {
	[AskRequest.name]: "a question",
	"ultimate.ask.run": "a to-do with a command",
	"ultimate.ask.do": "a to-do",
	"ultimate.branches.landing": "an owner's yes to land",
	"ultimate.branches.stopped": "an owner's word on a stopped branch",
	"ultimate.crew.stopped-agents": "an owner's word on stopped agents",
};

/** The open requests of `session` that wait for a person, with when each was raised. */
export async function waitingIn(session: SessionId, host: Host, root: Root) {
	return host.root(
		async (as) => {
			const requests = await as.get(SessionRequests, { session });
			const found: { request: string; kind: string; at: number }[] = [];
			for (let after: string | undefined; ; ) {
				const page = await requests.page({ closed: false, limit: 100, ...(after && { after }) }, as);
				for (const { request, type, raisedAt } of page.rows)
					if (!INBOX_ONLY.has(type) && !TO_READ.has(type) && type !== Proposal.name)
						found.push({ request, kind: KINDS[type] ?? "a card", at: raisedAt });
				if (page.next === undefined) return found;
				after = page.next;
			}
		},
		root,
		{ principal: { kind: "worker", session } },
	);
}

/**
 * Whether what `other` is may be named in `session`'s chat, and in its person's Inbox: not where its chat is Private, or
 * where somebody who reads `session` may not open it. A branch's `private` says only the latter.
 */
export const shownIn = async (other: SessionId, session: SessionId, root: Root) =>
	!(await isPrivate(other, root)) && (await everyReader(other, session, root));

/** The main conversation of `session` as its worker reported it last: its run and its newest entry's time. */
async function mainRun(session: SessionId, root: Root) {
	const agent = await agentsOf(session, root);
	if (agent === undefined) return undefined;
	const listed = await agent.conversations.watch(root);
	await listed.stop();
	const main = agent.main.value;
	return listed.value.rows.find(({ conversation }) => conversation === main);
}

const minutes = (ms: number) => `${Math.round(ms / 60_000)} min`;

/** What holds up the goal that @ultimate's `session` works on now; `open`: its criteria that aren't met yet, `since`: its start. */
export async function findingsOf(
	session: SessionId,
	{ open, since }: { readonly open: readonly string[]; readonly since: number },
	host: Host,
	root: Root,
): Promise<Finding[]> {
	const now = epochNow();
	const found: Finding[] = [];
	// Something waits for people: then nothing at work is no news of its own.
	let asks = false;
	const cards = async (at: SessionId, whose: string) => {
		// What was asked before the goal began belongs to no goal.
		const waiting = (await waitingIn(at, host, root)).filter(({ at: raised }) => raised >= since);
		if (waiting.length > 0) asks = true;
		for (const { request, kind, at: raised } of waiting)
			if (now - raised >= QUIET_MS)
				found.push({
					key: `card:${request}`,
					text: `${whose} ${kind} has waited for people for ${minutes(now - raised)} (request ${request}).`,
					people: true,
				});
	};
	await cards(session, "Your own");
	let busy = false;
	let last = 0;
	const mine = await mainRun(session, root);
	if (mine?.run.kind === "busy") busy = true;
	last = Math.max(last, mine?.lastActivityAt ?? 0);
	for (const one of await (await root.get(Coordinators, { session })).list({}, root)) {
		if (one.session === null) continue;
		const name = (await shownIn(one.session, session, root))
			? `The branch "${one.title}"`
			: `A Private branch (${one.branch})`;
		const before: boolean = asks;
		asks = false;
		await cards(one.session, `${name}'s`);
		const asking = asks;
		asks ||= before;
		const run = await mainRun(one.session, root);
		const since = now - (run?.lastActivityAt ?? now);
		last = Math.max(last, run?.lastActivityAt ?? 0);
		if (run?.run.kind === "busy" || one.state === "landing" || one.state === "starting") {
			busy = true;
			continue;
		}
		if (asking || one.resting || since < QUIET_MS) continue;
		const at = run?.lastActivityAt ?? 0;
		if (one.stopped)
			found.push({
				key: `stopped:${one.branch}:${at}`,
				text: `${name} has stood stopped for ${minutes(since)}: settle it now (tell it what to do, conclude it, or \`wait\`), or start another branch for its work.`,
				people: false,
			});
		else if (one.state === "failed")
			found.push({
				key: `refused:${one.branch}:${at}`,
				text: `${name}'s landing was refused, and its session has done nothing for ${minutes(since)}: tell it how to go on, or conclude it.`,
				people: false,
			});
		else if (one.state === "working")
			found.push({
				key: `quiet:${one.branch}:${at}`,
				text: `${name} has done nothing for ${minutes(since)} and submitted nothing: read its last answer and tell it what to do.`,
				people: false,
			});
	}
	if (!busy && !asks && last > 0 && now - last >= QUIET_MS && open.length > 0)
		found.push({
			key: `idle:${last}`,
			text: `Nothing has worked on the goal for ${minutes(now - last)}, and these criteria are open:\n${open.map((one) => `- ${one}`).join("\n")}\nStart what reaches them, or finish the goal.`,
			people: false,
		});
	return found;
}
