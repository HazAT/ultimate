// Agents whose runs failed, noticed by the harness: each minute it looks at every session Ultimate above all projects may
// open (`stuckOf`), and once one failed two minutes ago and still stands so, the owners get one card for all of them
// (`stopped-request.ts`) in Ultimate's name. A yes wakes Ultimate with the owner's own words, so that it looks at the cause
// and starts them with `go_on`; a decline leaves them. A new one that stops takes the card back and raises one for all.
// Branches at work are left out: Branches asks about them in cards of their own. Runs a person stopped aren't asked about.
// Each card is stored with what it named, so that after a load it is settled as before and nobody is asked twice.
import {
	arr,
	type Ctx,
	contribute,
	EpochMs,
	epochNow,
	epochOf,
	type FacetHost,
	isChordError,
	json,
	lt,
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
} from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf, RolePersons, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { GlobalNow } from "../agent/contract.server.ts";
import { Coordinators } from "../branches/contract.server.ts";
import { send } from "../shared/deliver.ts";
import { unlessEnded } from "../shared/errors.ts";
import { NOWHERE, raise } from "../shared/raise.ts";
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
/** How long a settled card is kept, so that the stops it named aren't asked about again, in ms. */
const KEEP = 7 * 86_400_000;

const Row = {
	request: str<RequestId>(),
	/** Each stop it named, as `session:since`, sorted, one per line. */
	keys: str(),
	input: json(StoppedAgentsInput, { version: 1 }),
	/**
	 * Open; an owner said yes and Ultimate was told; declined or expired, which leaves them; or taken back for a card that
	 * names others too, or as they went on: those aren't asked about.
	 */
	state: str<"open" | "yes" | "no" | "replaced">(),
	at: EpochMs,
};
const Table = crewPlugin.table("stopped-cards", { version: 1, columns: Row, key: ["request"] });
// As the members take it: a table's json column is no schema of a call.
const Card = obj({ ...Row, input: StoppedAgentsInput });
type Card = Static<typeof Card>;

/** Server code of this plugin only: it checks no caller. */
const CardStore = crewPlugin.local("stopped-cards", {
	version: 1,
	params: {},
	members: {
		all: method(obj({}), arr(Card)),
		put: method(Card),
	},
});

const keyOf = ({ session, since }: Pick<StoppedAgent, "session" | "since">) => `${session}:${since}`;
const keysOf = (agents: readonly StoppedAgent[]) => agents.map(keyOf).toSorted().join("\n");

/** The watch; answers the lines for Ultimate's `<now>` while a card is open. */
export function serveStoppedWatch(host: FacetHost<PiRoamPrincipal>): { above: () => Promise<string[]> } {
	let open: Card | undefined;
	host.serve(CardStore, (_params, self) => {
		const table = self.table(Table);
		return {
			all: (_args, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(table, (row) => lt(row.at, epochOf(Date.now() - KEEP)));
					const all: Card[] = [];
					for await (const row of tx.rows(table, query(Table))) all.push(row);
					return all;
				}, ctx),
			put: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(table, row);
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
						`Stopped, their runs failed: ${open.input.sessions.map(lineOf).join("; ")}. The owners are asked in a card whether you shall start them again; their yes comes here as their message.`,
					],
	};
}

const lineOf = ({ title, project, session, reason }: StoppedAgent) =>
	`"${title}"${project === "" ? "" : ` in ${project}`} (session ${session}): ${reason}`;

/** One look: settles what the owners answered, then raises, keeps or takes back the card. Answers the open one. */
async function look(host: Host, root: Root): Promise<Card | undefined> {
	// biome-ignore lint/plugin/empty-fallback: without Ultimate above all projects, or with its plugin off, nobody could start them: nothing to ask.
	const global = await (await root.get(GlobalNow, {}, { readyTimeout: 1_000 })).read({}, root).catch(() => null);
	if (global === null) return undefined;
	const store = await root.get(CardStore, {});
	const cards = await store.all({}, root);
	for (const card of cards.filter(({ state }) => state === "open")) await settle(card, global.session, root);
	const settled = await store.all({}, root);
	const asked = new Set(
		settled.filter(({ state }) => state === "yes" || state === "no").flatMap(({ keys }) => keys.split("\n")),
	);
	const branches = new Set(
		(
			await (await root.get(Coordinators, { session: global.session }, { readyTimeout: 2_000 })).list({}, root)
		).flatMap(({ session }) => (session === null ? [] : [session])),
	);
	const now = Date.now();
	const failed = (await stuckOf(global.session, undefined, host, root)).filter(
		({ code, since }) => code !== "stopped" && now - since >= WAIT,
	);
	const agents: StoppedAgent[] = [];
	for (const each of failed) {
		if (branches.has(each.session) || asked.has(keyOf(each))) continue;
		const { session, title, project, code, reason, detail, since } = await quoted(each, global.session, host, root);
		agents.push({ session, title, project, code, reason, detail, since });
	}
	const keys = keysOf(agents);
	const still = settled.find(({ state }) => state === "open");
	if (still !== undefined && still.keys === keys) return still;
	// Answered this very moment, it counts as answered.
	if (still !== undefined) {
		await withdraw(still.request, global.session, host, root);
		if (!(await settle(still, global.session, root))) return still;
	}
	if (agents.length === 0) return undefined;
	const input = { sessions: agents, branches: failedBranches(failed, branches) };
	const owners = await ownersOf(root);
	const { request } = await raise(
		{
			session: global.session,
			// The same while it isn't stored: a card raised before a crash is found again, never one settled.
			by: `stopped-agents:${hash(keys)}:${settled.filter((card) => card.keys === keys).length}`,
			call: NOWHERE,
			type: StoppedAgents.name,
			input,
			to: owners,
		},
		host,
		root,
	);
	const card = { request, keys, input, state: "open" as const, at: epochNow() };
	await store.put(card, root);
	return card;
}

const failedBranches = (failed: readonly StoppedAgent[], branches: ReadonlySet<SessionId>) =>
	failed.filter(({ session }) => branches.has(session)).length;

/**
 * Settles `card` by its outcome: an owner's yes tells Ultimate in their name; a decline or no answer in time leaves them;
 * taken back, or its place gone, it asked nobody. Answers false while it is open.
 */
async function settle(card: Card, global: SessionId, root: Root): Promise<boolean> {
	const store = await root.get(CardStore, {});
	const outcome = (await root.get(RequestOutcomeOf, { request: card.request })).outcome.value;
	if (outcome.kind === "open") return false;
	const [answer] = outcome.kind === "resolved" ? outcome.answers : [];
	if (answer !== undefined && (await isOwner(answer.person, root))) {
		const by = { kind: "person" as const, person: answer.person, name: answer.name ?? "" };
		// Their own press on the card, so in their own name; the same request again is placed once.
		const told = { session: global, id: `stopped-agents:${card.request}`, text: yesText(card, by.name) };
		await send({ ...told, whenBusy: "followUp" }, by, root);
	}
	const state =
		answer !== undefined ? "yes" : outcome.kind === "declined" || outcome.kind === "expired" ? "no" : "replaced";
	await store.put({ ...card, state, at: epochNow() }, root);
	return true;
}

const yesText = ({ input }: Card, name: string) =>
	[
		`I answered yes on the card "Agents stopped"${name === "" ? "" : ` (${name})`}: start these agents again once the cause is mended.`,
		...input.sessions.map((each) => `- ${lineOf(each)}${each.detail === "" ? "" : `: ${each.detail}`}`),
		"First look whether what stopped them is gone (the disk, the provider, whatever the errors say). If it is, wake them with ultimate__crew__tools__go_on({ sessions, note }), the note saying what happened and what changed; then tell me who went on. If it isn't, tell me what still blocks them, and don't start them.",
	].join("\n");

async function ownersOf(root: Root): Promise<PersonId[]> {
	const people = (await root.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value;
	const owners: PersonId[] = [];
	for (const person of people) if (await isOwner(person, root)) owners.push(person);
	return owners;
}

function withdraw(request: RequestId, session: SessionId, host: Host, root: Root): Promise<void> {
	return host.root(
		async (as) => {
			const { withdraw } = await as.get(SessionRequestWrites, { session });
			await withdraw({ request }, as).catch((error) => {
				// Settled this moment, or gone with its session: the next look settles it.
				if (!isChordError(error, "invalid") && !isChordError(error, "forbidden")) throw error;
			});
		},
		root,
		{ principal: { kind: "worker", session } },
	);
}

/** A short name for a set of stops, the same for the same set: a card raised again after a crash is found again. */
function hash(text: string): string {
	let h = 5381;
	for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
	return `${h.toString(36)}${text.length.toString(36)}`;
}
