// Ultimate's model: an @ultimate is one long session, so a model set for it moves the session that is there. What each one
// was moved to last is stored, so that a model somebody picked in its chat stays until the setting changes.
import {
	type Ctx,
	contribute,
	eq,
	type FacetHost,
	json,
	method,
	nul,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	SessionId,
	sleep,
	union,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { GlobalNow, Ultimates, ultimateIn } from "../agent/contract.server.ts";
import { agentsOf } from "../shared/agents.ts";
import { crewPlugin } from "./plugin.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How often it is looked at anyway, in ms: a setting switched off, a model offered again, a session back from the archive. */
const EVERY = 30_000;

export const Moved = crewPlugin.table("moved", {
	version: 1,
	columns: { session: SessionId, model: json(ModelChoice, { version: 1 }) },
	key: ["session"],
});

const One = obj({ session: SessionId });
const MovedStore = crewPlugin.local("moved-store", {
	version: 1,
	params: {},
	members: {
		last: method(One, union([ModelChoice, nul()])),
		moved: method(obj({ session: SessionId, model: ModelChoice })),
		forget: method(One),
	},
});

/** Forgets removed session `session`. */
export async function forgetMoved(session: SessionId, root: Root): Promise<void> {
	await (await root.get(MovedStore, {})).forget({ session }, root);
}

type Sources = {
	/** The model set for Ultimate at `place`, offered there or not. */
	readonly set: (place: WorkspaceId, root: Root) => Promise<ModelChoice | null>;
	readonly offered: (session: SessionId, model: ModelChoice, root: Root) => Promise<boolean>;
};

/** Keeps every @ultimate on the model set for it. Answers what to call when a setting changed. */
export function serveMoved(host: FacetHost<PiRoamPrincipal>, sources: Sources): () => void {
	let ring = () => {};
	host.serve(MovedStore, (_params, self) => {
		const table = self.table(Moved);
		return {
			last: ({ session }, ctx) => self.tx(async (tx) => (await tx.get(table, { session }))?.model ?? null, ctx),
			moved: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(table, row);
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(table, (row) => eq(row.session, session));
					return null;
				}, ctx),
		};
	});
	contribute(host, crewPlugin.id("ultimates-models"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const { places } = self.get(Ultimates, {});
		self.on(places, () => ring());
		self.onLive(async (ctx) => {
			/** Told once per time it fails. */
			const failing = new Set<WorkspaceId>();
			for (;;) {
				const rung = Promise.withResolvers<void>();
				ring = rung.resolve;
				for (const place of places.value)
					try {
						await runtime.value.host.root((root) => moveAt(place, sources, root), ctx);
						failing.delete(place);
					} catch (error) {
						ctx.abortSignal?.throwIfAborted();
						if (!failing.has(place)) reportError("crew: setting an @ultimate's model; tried again", error, ctx);
						failing.add(place);
					}
				await Promise.race([rung.promise, sleep(EVERY, ctx)]);
			}
		});
	});
	return () => ring();
}

async function moveAt(place: WorkspaceId, { set, offered }: Sources, root: Root): Promise<void> {
	const things = await root.get(Things, {});
	const pi = await things.pi({}, root);
	const isGlobal = place === pi || place === PI_WORKSPACE;
	// An archived or removed project's things are given to nobody, the server too: it is left alone until restored.
	if (!isGlobal && (await things.archivedOf({ workspaces: [place] }, root))[0]?.archived !== false) return;
	const session = isGlobal
		? (await (await root.get(GlobalNow, {})).read({}, root))?.session
		: await ultimateIn(place, root);
	if (!session) return;
	const store = await root.get(MovedStore, {});
	const last = await store.last({ session }, root);
	const model = await set(place, root);
	if (model === null) {
		if (last !== null) await store.forget({ session }, root);
		return;
	}
	if (last !== null && isSame(last, model)) return;
	const [state] = await things.archivedOf({ workspaces: [session] }, root);
	// It keeps its model meanwhile: moved once it can be.
	if (state?.archived !== false || !(await offered(session, model, root))) return;
	const agents = await agentsOf(session, root);
	if (agents === undefined) return;
	const main = agents.main.value;
	await agents.setModel!({ model, ...(main !== null && { conversation: main }) }, root);
	await store.moved({ session, model }, root);
}

const isSame = (a: ModelChoice, b: ModelChoice) =>
	a.provider === b.provider && a.model === b.model && a.thinking === b.thinking;
