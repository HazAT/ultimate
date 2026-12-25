// How much is used of the plans whose service has to be asked (`sources.ts`). It is asked after an answer that such a
// provider gave, with the provider's own sign-in, which stays in this process and goes to that service alone. The last
// figures are kept until newer ones come.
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
	str,
	ThingId,
	WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type BuiltInModelProvider, builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { callerOfPrincipal, givesTo, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ownWorker } from "../shared/admit.ts";
import { Plans, Reading } from "./contract.ts";
import { Answered } from "./own.ts";
import { barPlugin } from "./plugin.ts";
import { SOURCES, type Told } from "./sources.ts";

/** Between two questions about one provider, however many sessions use it. */
const EVERY = 5 * 60_000;
const PATIENCE = 15_000;
/** A provider nobody asked about for so long is gone. */
const FORGET = 60 * 24 * 60 * 60_000;

/** `reading.at` is `NO_TIME` until the service told anything. */
const Kept = obj({ type: str(), askedAt: EpochMs, reading: Reading });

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

/** The kinds whose service can be asked, each with its type. A Pi Roam that doesn't know a service has no kind for it. */
const TYPES: ReadonlyMap<KindName, string> = new Map(
	Object.keys(SOURCES).flatMap((type) => {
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
					const before = of[thing]?.reading ?? { thing, plan: "", at: NO_TIME, failed: false, limits: [] };
					if (typeof told === "string" && !before.failed)
						console.warn(`ultimate.bar: no new limits of ${type}: ${told}`);
					const reading =
						typeof told === "string"
							? { ...before, limits: [...before.limits], failed: true }
							: { thing, plan: told.plan, at: askedAt, failed: false, limits: told.limits };
					of[thing] = { type, askedAt, reading };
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
			return {
				answered: async ({ thing }, ctx) => {
					const provider = given.value[thing];
					const type = provider?.ticks.includes("use") ? TYPES.get(provider.kind) : undefined;
					if (type !== undefined) await asking.used({ workspace: session, thing, type }, ctx);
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
				plans: self.derive([open, asking.of], ([open, of]) =>
					open.flatMap(({ thing, kind, name }) => {
						const reading = of[thing]?.reading;
						return reading === undefined || reading.at === NO_TIME ? [] : [{ ...reading, kind, name }];
					}),
				),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({}) : deny("bar: only a person has a page")),
		},
	);
}

/** Why a service told nothing, in words of our own. */
class Refused extends Error {}

/** What the service says of the plan that `thing` is signed in to. */
async function tell({ workspace, thing, type }: Asked, ctx: Ctx<PiRoamPrincipal>): Promise<Told> {
	const { url, headers, read } = SOURCES[type]!;
	const Kind: BuiltInModelProvider = builtInKindOf(type)!;
	const provider = await ctx.get(Kind.contract, { workspace, thing: thing as never });
	const { method, status } = provider.info.value;
	if (method !== "oauth" || status !== "signedIn") throw new Refused("nobody is signed in");
	// Pi Roam refuses this for a provider somebody configured, as with an address of its own. So a sign-in never goes to a
	// service it isn't for.
	const allowed = await withTicks(provider, "use")
		?.authorize({}, ctx)
		.catch(() => undefined);
	if (allowed === undefined)
		throw new Refused("Pi Roam doesn't hand out the sign-in, as when the provider is configured");
	const sent = headers(allowed.auth);
	if (sent === undefined) throw new Refused("the sign-in has nothing to ask with");
	const answer = await fetch(url, {
		headers: { accept: "application/json", ...sent },
		redirect: "error",
		...(ctx.abortSignal && { signal: ctx.abortSignal }),
	});
	if (!answer.ok) throw new Refused(`the service said ${answer.status}`);
	const told = read(await answer.json().catch(() => undefined));
	if (told === undefined) throw new Refused("the service's answer names no limit");
	return told;
}
