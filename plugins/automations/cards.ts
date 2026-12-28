// A card's way to a person's Inbox and their answer back. It is raised under a stable name, so it is there once, and taken
// back as soon as nobody needs it any more. Server code of this plugin only.
import {
	awaitWithContext,
	type Ctx,
	type Host,
	isChordError,
	type PersonId,
	type PiRoamPrincipal,
	type RequestId,
	type SessionId,
	SessionRequestWrites,
	until,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, RequestOutcomeOf, type ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ToDos } from "../ask/contract.server.ts";
import { NOWHERE, raise } from "../shared/raise.ts";
import type { Automation, Problem, SignIn } from "./contract.ts";
import { standing } from "./delivery.ts";
import { type Reply, type Report, ReportRequest } from "./report.ts";
import { personOf } from "./rights.ts";

type Root = Ctx<PiRoamPrincipal>;

export type Card = {
	/** What makes it the same card. */
	readonly call: string;
	readonly report: Report;
	/** What to run, where that is what it asks for. */
	readonly signIn: SignIn | null;
};

type Records = {
	/** The automation as it is now, and whether the card still says something; `undefined`: it was deleted. */
	readonly look: (ctx: Root) => Promise<{ readonly automation: Automation; readonly wanted: boolean } | undefined>;
	/** Settles with the next change of any automation. */
	readonly changed: () => Promise<void>;
	/** The card's request; empty: it is being raised, and a crash may have cut that off. `undefined`: nobody tried yet. */
	readonly raised: (ctx: Root) => Promise<RequestId | "" | undefined>;
	readonly keep: (request: RequestId | "", ctx: Root) => Promise<void>;
	readonly gone: (session: SessionId, ctx: Root) => Promise<void>;
	readonly paused: (problem: Problem, ctx: Root) => Promise<void>;
};

/** Who did what with a card. No `act`: it had a command, and they ran it or said that it is done. */
export type Answered = { readonly person: PersonId; readonly name: string; readonly reply: Partial<Reply> };

/** Shows `card` to the person its automation runs for and waits for them; `undefined`: nobody answers it any more. */
export async function askPerson(
	card: Card,
	records: Records,
	runtime: ServerRuntime,
	root: Root,
): Promise<Answered | undefined> {
	const { session } = card.report;
	const { host } = runtime;
	let request = await records.raised(root);
	if (!request) {
		const found = await records.look(root);
		// One that a crash cut off may be there: it is raised, which finds it, and taken back below.
		if (found === undefined || (request === undefined && !found.wanted)) return undefined;
		const problem = await standing(found.automation, host, root);
		if (problem === "gone") await records.gone(session, root);
		else if (problem !== "none") await records.paused(problem, root);
		if (problem !== "none") return undefined;
		await records.keep("", root);
		// One that looks always runs for a person (`mayLook`).
		request = await raised(card, personOf(found.automation.setBy)!, runtime, root);
		await records.keep(request, root);
	}
	const { outcome } = await root.get(RequestOutcomeOf, { request });
	const { context, cancel } = withCancel(root);
	const settled = until(outcome, ({ kind }) => kind !== "open", context);
	// biome-ignore lint/plugin/silent-catch: awaited below; this only keeps a rejection before that from counting as unhandled.
	settled.catch(() => {});
	try {
		for (;;) {
			const changed = records.changed();
			// What they answered counts, whatever changed since.
			if (outcome.value.kind === "open" && !(await records.look(root))?.wanted) {
				await withdraw(request, session, host, root);
				return undefined;
			}
			const end = await Promise.race([settled, awaitWithContext(changed, context)]);
			if (end === undefined) continue;
			const [answer] = end.kind === "resolved" ? end.answers : [];
			// The type's own schema checked it.
			return answer && { person: answer.person, name: answer.name ?? "", reply: answer.answer as Partial<Reply> };
		}
	} finally {
		cancel();
	}
}

async function raised(
	{ call, report, signIn }: Card,
	to: PersonId,
	{ host, home }: ServerRuntime,
	root: Root,
): Promise<RequestId> {
	if (signIn !== null)
		try {
			const machine = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value;
			const { session } = report;
			const todos = await root.get(ToDos, {}, { readyTimeout: 10_000 });
			return (await todos.ask({ session, call, ...signIn, machine, folder: home, to }, root)).request;
		} catch (error) {
			// They or its agents may have no terminal there, or `ultimate.ask` is off: then the card only says it.
			if (!["invalid", "forbidden", "unavailable", "not_ready"].some((code) => isChordError(error, code as never)))
				throw error;
		}
	const { session } = report;
	const asked = { session, by: call, call: NOWHERE, type: ReportRequest.name, input: report, to: [to] };
	return (await raise(asked, host, root)).request;
}

function withdraw(
	request: RequestId,
	session: SessionId,
	host: Pick<Host<PiRoamPrincipal>, "root">,
	root: Root,
): Promise<void> {
	return host.root(
		async (as) => {
			const { withdraw } = await as.get(SessionRequestWrites, { session });
			await withdraw({ request }, as).catch((error) => {
				// Closed this moment, or gone with its session.
				if (!isChordError(error, "invalid") && !isChordError(error, "forbidden")) throw error;
			});
		},
		root,
		{ principal: { kind: "worker", session } },
	);
}

/** What the agent gets as the message of whoever pressed: their own words, and none of what others wrote. */
export function askedFor({ reply: { act, words = "" } }: Answered, { name, automation, run, count }: Report): string {
	const which = `the automation "${name}" (${automation})`;
	return act === "less"
		? `${words.trim()}\n\n(I wrote this on a card in my Inbox: I want less like run ${run} of ${which}. Change what it counts as news.)`
		: `${which[0]!.toUpperCase()}${which.slice(1)} could not look, ${count} ${count === 1 ? "time" : "times in a row"}. Find out why and repair it.`;
}
