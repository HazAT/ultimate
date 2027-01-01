// How much is used of the plans whose service has to be asked (`sources.ts`). It is asked after an answer that such a
// provider gave, with the provider's own sign-in, which stays in this process and goes to that service alone. The last
// figures are kept until newer ones come.
import { createHash } from "node:crypto";
import {
	allow,
	BACKGROUND_CONTEXT,
	type Ctx,
	constant,
	deny,
	EpochMs,
	epochNow,
	type FacetHost,
	type KindName,
	map,
	method,
	NO_TIME,
	obj,
	type PiRoamPrincipal,
	reportError,
	type Static,
	str,
	ThingId,
	WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type BuiltInModelProvider, builtInKindOf, NO_CONFIG } from "@earendil-works/pi-roam/v1/providers";
import { callerOfPrincipal, givesTo, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ownWorker } from "../shared/admit.ts";
import { Plans, Reading } from "./contract.ts";
import { Answered } from "./own.ts";
import { barPlugin } from "./plugin.ts";
import { SOURCES, type Told, UNTOLD } from "./sources.ts";

/** Between two questions about one provider, however many sessions use it. */
const EVERY = 5 * 60_000;
const PATIENCE = 15_000;
/** A provider nobody asked about for so long is gone. */
const FORGET = 60 * 24 * 60 * 60_000;

/** `account`: a fingerprint of the one it was signed in to when it was read last; empty: not known. */
const Kept = obj({ type: str(), account: str(), askedAt: EpochMs, reading: Reading });
type Kept = Static<typeof Kept>;

const Readings = barPlugin.document("plans", {
	version: 1,
	schema: obj({ of: map(Kept) }),
	initial: () => ({ of: {} }),
	persist: true,
	checkpointWhen: () => true,
});

type Asked = { readonly workspace: WorkspaceId; readonly thing: ThingId; readonly type: string };

/** Server code only: it asks nobody who they are. */
const Asking = barPlugin.local("asking", {
	version: 1,
	params: {},
	members: {
		of: map(Kept),
		/** Asks about `thing`, as `workspace` has it, whose plan was used just now: now, or once `EVERY` is over. */
		used: method(obj({ workspace: WorkspaceId, thing: ThingId, type: str() }), obj({})),
		/** Asks about it if nobody ever did. */
		first: method(obj({ workspace: WorkspaceId, thing: ThingId, type: str() }), obj({})),
	},
});

/** The kinds whose plan is shown, each with its type. A Pi Roam that doesn't know a service has no kind for it. */
const TYPES: ReadonlyMap<KindName, string> = new Map(
	[...Object.keys(SOURCES), ...UNTOLD].flatMap((type) => {
		const kind = builtInKindOf(type);
		return kind === undefined ? [] : [[kind.name, type] as const];
	}),
);

export function servePlans(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Asking, (_params, self) => {
		const readings = self.document(Readings);
		const runtime = self.registry(ServerRuntime);
		const waiting = new Map<ThingId, ReturnType<typeof setTimeout>>();
		const asking = new Set<ThingId>();
		let ended = false;
		self.onLive(async (ctx) => {
			ctx.abortSignal?.addEventListener("abort", () => {
				ended = true;
				for (const timer of waiting.values()) clearTimeout(timer);
			});
		});

		const used = async (asked: Asked): Promise<void> => {
			const { thing } = asked;
			if (ended || waiting.has(thing)) return;
			const since = Date.now() - (readings.value.of[thing]?.askedAt ?? 0);
			// A clock that was set back doesn't count.
			const pause = asking.has(thing) ? EVERY : since >= 0 ? EVERY - since : 0;
			if (pause <= 0) return ask(asked);
			// What was used since the last question, or while it is under way, is asked for later.
			const later = () => {
				waiting.delete(thing);
				used(asked).catch((error) => {
					if (!ended) reportError("bar: keeping how much of a plan is used", error);
				});
			};
			waiting.set(thing, setTimeout(later, pause));
		};
		const ask = async (asked: Asked): Promise<void> => {
			const { thing, type } = asked;
			asking.add(thing);
			try {
				const context = withAbortSignal(AbortSignal.timeout(PATIENCE), BACKGROUND_CONTEXT);
				const told = await runtime.value.host
					.root((root) => tell(asked, root), context)
					// Not the error itself: what a service or a fetch says may quote what was sent.
					.catch((error: unknown) => (error instanceof Refused ? error.message : "it could not be asked"));
				await self.tx(async (tx) => {
					const { of } = await tx.draft(readings);
					const askedAt = epochNow();
					if (typeof told !== "string") {
						const { account, plan, limits } = told;
						of[thing] = { type, account, askedAt, reading: { thing, plan, at: askedAt, check: "told", limits } };
					} else {
						const known = of[thing];
						const before = known?.reading ?? { thing, plan: "", at: NO_TIME, check: "told", limits: [] };
						const check = told === CLOSED || told === TELLS_NOBODY ? "closed" : "failed";
						if (before.check !== check) console.warn(`ultimate.bar: no new limits of ${type}: ${told}`);
						const reading = { ...before, limits: [...before.limits], check: check as Reading["check"] };
						of[thing] = { type, account: known?.account ?? "", askedAt, reading };
					}
					for (const [old, each] of Object.entries(of)) if (each.askedAt < askedAt - FORGET) delete of[old];
				}, BACKGROUND_CONTEXT);
			} finally {
				asking.delete(thing);
			}
		};
		return {
			of: self.derive([readings], ([{ of }]) => of),
			used: async (asked) => {
				await used(asked);
				return {};
			},
			first: async (asked) => {
				const { thing } = asked;
				if (!ended && !asking.has(thing) && readings.value.of[thing] === undefined) await ask(asked);
				return {};
			},
		};
	});

	host.serve(
		Answered,
		({ session }, _principal, _admitted, self) => {
			const given = givesTo(self, session, { kind: "agent", session });
			const asking = self.get(Asking, {});
			const runtime = self.registry(ServerRuntime);
			const typeOf = (thing: string) => {
				const provider = given.value[thing];
				return provider?.ticks.includes("use") ? TYPES.get(provider.kind) : undefined;
			};
			return {
				answered: async ({ thing }, ctx) => {
					const type = typeOf(thing);
					if (type === undefined) return {};
					const workspace = session;
					const others = Object.keys(given.value).filter((each) => each !== thing && typeOf(each) === type);
					// One that can't be asked itself may share its plan with others that can.
					const readable = await runtime.value.host.root(async (root) => {
						const found: ThingId[] = [];
						if (others.length === 0 || !(await isConfigured({ workspace, thing, type }, root))) return found;
						for (const each of others as ThingId[])
							if (!(await isConfigured({ workspace, thing: each, type }, root))) found.push(each);
						return found;
					}, ctx);
					for (const each of readable.length > 0 ? readable : [thing])
						await asking.used({ workspace, thing: each, type }, ctx);
					return {};
				},
			};
		},
		{ admit: ownWorker },
	);

	host.serve(
		Plans,
		({ workspace }, principal, _admitted, self) => {
			// Who may open a provider there, and nobody else.
			const given = givesTo(self, workspace, callerOfPrincipal(principal));
			const asking = self.get(Asking, {});
			const open = self.derive([given], ([given]) =>
				Object.entries(given)
					.filter(([, { kind, ticks }]) => TYPES.has(kind) && ticks.includes("read"))
					.map(([thing, { kind, name }]) => ({ thing: thing as ThingId, kind, name })),
			);
			// Once, so that a page has figures before the first answer.
			self.on(open, async ({ value }, ctx) => {
				for (const { thing, kind } of value) await asking.first({ workspace, thing, type: TYPES.get(kind)! }, ctx);
			});
			return {
				plans: self.derive([open, asking.of], ([open, of]) => {
					const known = open.flatMap(({ thing, kind, name }) => {
						const kept = of[thing];
						return kept === undefined ? [] : [{ kind, name, kept }];
					});
					const all = known.map(({ kept }) => kept);
					return known
						.filter(({ kept }) => isShown(kept, all))
						.map(({ kind, name, kept }) => ({ ...kept.reading, kind, name }));
				}),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({}) : deny("bar: only a person has a page")),
		},
	);
}

/** Whether a page shows `kept`, of `all` it may show: a plan once, by the provider that can be asked and has the newest figures. */
function isShown(kept: Kept, all: readonly Kept[]): boolean {
	const { reading } = kept;
	const others = all.filter((each) => each !== kept && each.type === kept.type && each.reading.at !== NO_TIME);
	// Whose plan it is isn't known. Beside figures of another provider of that service it most likely is the same.
	if (reading.at === NO_TIME) return reading.check === "closed" && others.length === 0;
	const order = [kept, ...others.filter(({ account }) => account !== "" && account === kept.account)].toSorted(
		({ reading: a }, { reading: b }) =>
			Number(a.check === "closed") - Number(b.check === "closed") || b.at - a.at || (a.thing < b.thing ? -1 : 1),
	);
	return order[0] === kept;
}

const providerOf = ({ workspace, thing, type }: Asked, ctx: Ctx<PiRoamPrincipal>) => {
	const Kind: BuiltInModelProvider = builtInKindOf(type)!;
	return ctx.get(Kind.contract, { workspace, thing: thing as never });
};

/** Whether somebody gave it an address, a header or a changed model: then Pi Roam hands its sign-in to nobody but itself. */
const isConfigured = async (asked: Asked, ctx: Ctx<PiRoamPrincipal>) =>
	withTicks(await providerOf(asked, ctx), "configure")?.config.value.revision !== NO_CONFIG;

const CLOSED = "Pi Roam hands out no sign-in of a provider that has a configuration";
const TELLS_NOBODY = "its service tells nobody how much of the plan is used";

/** Why a service told nothing, in words of our own. */
class Refused extends Error {}

/** What the service says of the plan that `thing` is signed in to. */
async function tell(asked: Asked, ctx: Ctx<PiRoamPrincipal>): Promise<Told & { readonly account: string }> {
	const provider = await providerOf(asked, ctx);
	const { method, status } = provider.info.value;
	if (method !== "oauth") throw new Refused("it is signed in without a plan");
	if (await isConfigured(asked, ctx)) throw new Refused(CLOSED);
	if (status !== "signedIn") throw new Refused("nobody is signed in");
	const source = SOURCES[asked.type];
	if (source === undefined) throw new Refused(TELLS_NOBODY);
	const { url, headers, account, read } = source;
	// Pi Roam refuses it for a configured one too, so a sign-in never goes to a service it isn't for.
	const allowed = await withTicks(provider, "use")
		?.authorize({}, ctx)
		// biome-ignore lint/plugin/empty-fallback: the refusal below says it in words of ours; Pi Roam's may quote the sign-in.
		.catch(() => undefined);
	if (allowed === undefined) throw new Refused("Pi Roam didn't hand out the sign-in");
	const sent = headers(allowed.auth);
	if (sent === undefined) throw new Refused("the sign-in has nothing to ask with");
	const answer = await fetch(url, {
		headers: { accept: "application/json", ...sent },
		redirect: "error",
		...(ctx.abortSignal && { signal: ctx.abortSignal }),
	});
	if (!answer.ok) throw new Refused(`the service said ${answer.status}`);
	// biome-ignore lint/plugin/empty-fallback: an answer that isn't JSON names no limit, which the refusal below says.
	const told = read(await answer.json().catch(() => undefined));
	if (told === undefined) throw new Refused("the service's answer names no limit");
	const whose = account(allowed.auth);
	return {
		...told,
		account: whose === undefined ? "" : createHash("sha256").update(whose).digest("hex").slice(0, 16),
	};
}
