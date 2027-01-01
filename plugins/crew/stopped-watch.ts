// Agents whose runs failed, noticed by the harness: each minute it looks at every session Ultimate above all projects may
// open (`stuckOf`), and once one failed two minutes ago and still stands so, the owners get one card for all of them
// (`stopped-request.ts`) in Ultimate's name. A yes wakes Ultimate with the owner's own message, which names them by session
// and cause alone, so that it looks at them and starts them with `go_on`; a decline leaves them. One more that stops, or
// one that goes on, takes the card back, and the next look raises one for those that stand. Branches' sessions are left out:
// Branches asks about them in cards of its own. Runs a person stopped aren't asked about. Each card is stored before it is
// raised, under an id of its own, so that a load finds it again and asks nobody twice about the same stop.
import {
	arr,
	type Ctx,
	contribute,
	EpochMs,
	epochNow,
	type FacetHost,
	inArray,
	isChordError,
	json,
	method,
	obj,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	query,
	type RequestId,
	reportError,
	type SessionId,
	SessionRequestWrites,
	type Static,
	sleep,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf, RolePersons, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { GlobalNow } from "../agent/contract.server.ts";
import { BranchStarter } from "../branches/contract.server.ts";
import { send } from "../shared/deliver.ts";
import { unlessEnded } from "../shared/errors.ts";
import { NOWHERE, raise } from "../shared/raise.ts";
import type { StuckSession } from "./own.ts";
import { isOwner } from "./owners.ts";
import { crewPlugin } from "./plugin.ts";
import { type StoppedAgent, StoppedAgents, StoppedAgentsInput } from "./stopped-request.ts";
import { quoted, stuckOf } from "./stuck.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];

/** How long a failed run stands before the owners are asked: one that goes on by itself meanwhile isn't news, in ms. */
const WAIT = 2 * 60_000;
/** How often it looks, in ms. */
const EVERY = 60_000;
/** How long `ultimate.branches` may take to say whether a session is a branch's, while it doesn't run, in ms. */
const READY = { readyTimeout: 2_000 };

type State = "raising" | "open" | "yes" | "no" | "replaced";

const Row = {
	/** Its own, made before it is raised: what Pi Roam knows it by, so that a raise cut off finds it again. */
	id: str(),
	/** The Ultimate above all projects it was raised in the name of. */
	global: str<SessionId>(),
	/** One for each owner, as Pi Roam asks each by name; empty while it is raised. */
	requests: json(arr(str<RequestId>()), { version: 1 }),
	/** Each stop it names, as `session:since`, sorted, one per line. */
	keys: str(),
	input: json(StoppedAgentsInput, { version: 1 }),
	/**
	 * Being raised; open; an owner said yes and Ultimate was told; declined or expired, which leaves them; or taken back,
	 * for a card that names others, or as they went on: those stops are asked about again.
	 */
	state: str<State>(),
	at: EpochMs,
};
export const Table = crewPlugin.table("stopped-cards", { version: 1, columns: Row, key: ["id"] });
// As the members take it: a table's json column is no schema of a call.
const Card = obj({ ...Row, requests: arr(str<RequestId>()), input: StoppedAgentsInput });
type Card = Static<typeof Card>;

/** Server code of this plugin only: it checks no caller. */
const CardStore = crewPlugin.local("stopped-cards", {
	version: 1,
	params: {},
	members: {
		all: method(obj({}), arr(Card)),
		put: method(Card),
		drop: method(obj({ ids: arr(str()) })),
	},
});

const keyOf = ({ session, since }: Pick<StoppedAgent, "session" | "since">) => `${session}:${since}`;
const keysOf = (agents: readonly StoppedAgent[]) => agents.map(keyOf).toSorted().join("\n");
const SETTLED: ReadonlySet<State> = new Set(["yes", "no"]);

/** The watch; answers the lines for Ultimate's `<now>` while a card is open. */
export function serveStoppedWatch(host: FacetHost<PiRoamPrincipal>): { above: () => Promise<string[]> } {
	let open: Card | undefined;
	host.serve(CardStore, (_params, self) => {
		const table = self.table(Table);
		return {
			all: (_args, ctx) =>
				self.tx(async (tx) => {
					const all: Card[] = [];
					for await (const row of tx.rows(table, query(Table))) all.push(row);
					return all;
				}, ctx),
			put: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(table, row);
					return null;
				}, ctx),
			drop: ({ ids }, ctx) =>
				self.tx(async (tx) => {
					if (ids.length > 0) tx.deleteWhere(table, (row) => inArray(row.id, ids));
					return null;
				}, ctx),
		};
	});
	contribute(host, crewPlugin.id("stopped-watch"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			while (!ctx.abortSignal?.aborted) {
				try {
					open = await runtime.value.host.root((root) => look(runtime.value.host, root), ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted) return;
					reportError("crew: looking for agents that stopped; tried again", error, ctx);
				}
				await sleep(EVERY, ctx).catch(unlessEnded(ctx));
			}
		});
	});
	return {
		above: async () =>
			open === undefined
				? []
				: [
						`The owners are asked in a card whether you shall start ${named(open)} again, whose runs failed; their yes comes here as their message.`,
					],
	};
}

/** The agents of `card` by session and cause alone: names and errors are others' words, no owner's. */
const named = ({ input }: Card) => input.sessions.map(({ session, code }) => `session ${session} (${code})`).join(", ");

/** One look: settles what the owners answered, then raises, keeps or takes back the card. Answers the open one. */
async function look(host: Host, root: Root): Promise<Card | undefined> {
	// biome-ignore lint/plugin/empty-fallback: without Ultimate above all projects, or with its plugin off, nobody could start them: nothing to ask.
	const global = await (await root.get(GlobalNow, {}, { readyTimeout: 1_000 })).read({}, root).catch(() => null);
	if (global === null) return undefined;
	const store = await root.get(CardStore, {});
	for (const card of await store.all({}, root)) {
		// One of an Ultimate made anew since: its requests closed with it, or are taken back; a yes on it counts here.
		if (card.global !== global.session && card.state === "raising")
			await store.put({ ...card, state: "replaced", at: epochNow() }, root);
		else if (card.global !== global.session && card.state === "open") {
			await withdraw(card, host, root);
			await settle(card, global.session, host, root);
		} else if (card.state === "raising") await raised(card, host, root);
		else if (card.state === "open") await settle(card, global.session, host, root);
	}
	const cards = await store.all({}, root);
	const now = Date.now();
	const failed: StuckSession[] = [];
	for (const each of await stuckOf(global.session, undefined, host, root))
		if (each.code !== "stopped" && now - each.since >= WAIT) failed.push(each);
	const branches = new Set<SessionId>();
	for (const { session } of failed) if (await isBranch(session, root)) branches.add(session);
	const standing = new Set(failed.map(keyOf));
	// What was answered counts while a stop it named still stands; a card taken back, not at all.
	const gone = cards.filter(
		({ state, keys }) =>
			state === "replaced" || (SETTLED.has(state) && !keys.split("\n").some((key) => standing.has(key))),
	);
	await store.drop({ ids: gone.map(({ id }) => id) }, root);
	const asked = new Set(cards.filter(({ state }) => SETTLED.has(state)).flatMap(({ keys }) => keys.split("\n")));
	const agents: StoppedAgent[] = [];
	for (const each of failed) {
		if (branches.has(each.session) || asked.has(keyOf(each))) continue;
		const { session, title, project, code, reason, detail, since } = await quoted(each, global.session, host, root);
		agents.push({ session, title, project, code, reason, detail, since });
	}
	const keys = keysOf(agents);
	const still = cards.find(({ state }) => state === "open" || state === "raising");
	if (still !== undefined && still.keys === keys) return still;
	if (still !== undefined) {
		await withdraw(still, host, root);
		// Answered this very moment: that counts, and the next look starts from it.
		if ((await settle(still, global.session, host, root)) !== "replaced") return undefined;
	}
	if (agents.length === 0) return undefined;
	const card: Card = {
		id: uuidv7(),
		global: global.session,
		requests: [],
		keys,
		input: { sessions: agents, branches: branches.size },
		state: "raising",
		at: epochNow(),
	};
	await store.put(card, root);
	return raised(card, host, root);
}

/** Whether `session` is a branch's, which Branches asks about itself; none while Branches doesn't run. */
async function isBranch(session: SessionId, root: Root): Promise<boolean> {
	try {
		return (await (await root.get(BranchStarter, { session }, READY)).read({}, root)) !== null;
	} catch (error) {
		if (isChordError(error, "unavailable") || isChordError(error, "not_ready")) return false;
		throw error;
	}
}

/**
 * Raises `card` in its Ultimate's name, one request for each owner; raised before under the same id, each is that one. A
 * card raised anew after a load names no failure's words: whether they may be shown may have changed meanwhile.
 */
async function raised(card: Card, host: Host, root: Root): Promise<Card> {
	const again = card.requests.length === 0 && card.state === "raising" && card.at < started;
	const input = again
		? { ...card.input, sessions: card.input.sessions.map((each) => ({ ...each, detail: "" })) }
		: card.input;
	const requests: RequestId[] = [];
	for (const owner of await ownersOf(root)) {
		const asked = {
			session: card.global,
			by: `stopped-agents:${card.id}:${owner}`,
			call: NOWHERE,
			type: StoppedAgents.name,
			input,
			to: [owner],
		};
		requests.push((await raise(asked, host, root)).request);
	}
	const open: Card = { ...card, requests, state: "open" };
	await (await root.get(CardStore, {})).put(open, root);
	return open;
}

/** When this server started: a card still being raised from before was cut off. */
const started = Date.now();

/**
 * Settles `card` by its owners' answers, the first that decides: a yes tells Ultimate `to` in that owner's name; a decline
 * leaves them, as no answer in time does; taken back, or its place gone, it asked nobody. The others are taken back first.
 * Answers its state now.
 */
async function settle(card: Card, to: SessionId, host: Host, root: Root): Promise<State> {
	if (card.state !== "open") return card.state;
	const outcomes = [];
	for (const request of card.requests) outcomes.push((await root.get(RequestOutcomeOf, { request })).outcome.value);
	const decided: { at: number; yes: boolean; person: PersonId; name: string }[] = [];
	for (const outcome of outcomes) {
		if (outcome.kind === "resolved")
			for (const { person, name = "" } of outcome.answers) decided.push({ at: outcome.at, yes: true, person, name });
		if (outcome.kind === "declined") decided.push({ at: outcome.at, yes: false, person: outcome.by, name: "" });
	}
	let first: (typeof decided)[number] | undefined;
	for (const each of decided.toSorted((a, b) => a.at - b.at))
		if (await isOwner(each.person, root)) {
			first = each;
			break;
		}
	const open = outcomes.some(({ kind }) => kind === "open");
	if (first === undefined && open) return "open";
	// Taken back before it counts as settled: a load meanwhile finds it open, and settles it again.
	if (open) await withdraw(card, host, root);
	if (first?.yes === true) {
		// Their own press on the card, so in their own name; the same card again is placed once.
		const told = { session: to, id: `stopped-agents:${card.id}`, text: yesText(card) };
		await send({ ...told, whenBusy: "followUp" }, { kind: "person", person: first.person, name: first.name }, root);
	}
	const expired = outcomes.some(({ kind }) => kind === "expired");
	const state: State = first !== undefined ? (first.yes ? "yes" : "no") : expired ? "no" : "replaced";
	await (await root.get(CardStore, {})).put({ ...card, state, at: epochNow() }, root);
	return state;
}

const yesText = (card: Card) =>
	`I answered yes on the card "Agents stopped": start them again once the cause is mended: ${named(card)}. ` +
	"Look at them with ultimate__crew__tools__stuck, and at what stopped them (the disk, the provider, whatever the errors say). " +
	"If it is gone, wake them with ultimate__crew__tools__go_on({ sessions, note }), the note saying what happened and what changed, and tell me who went on. " +
	"If it isn't, tell me what still blocks them, and don't start them.";

async function ownersOf(root: Root): Promise<PersonId[]> {
	const people = (await root.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value;
	const owners: PersonId[] = [];
	for (const person of people) if (await isOwner(person, root)) owners.push(person);
	return owners;
}

/** Takes back the open requests of `card`, in its Ultimate's name. */
async function withdraw(card: Card, host: Host, root: Root): Promise<void> {
	for (const request of card.requests)
		await host.root(
			async (as) => {
				const { withdraw } = await as.get(SessionRequestWrites, { session: card.global });
				await withdraw({ request }, as).catch((error) => {
					// Settled this moment, or gone with its session: settled by its outcome.
					if (!["invalid", "forbidden", "gone"].some((code) => isChordError(error, code as never))) throw error;
				});
			},
			root,
			{ principal: { kind: "worker", session: card.global } },
		);
}
