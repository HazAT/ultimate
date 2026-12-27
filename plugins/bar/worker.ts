// Follows what a session's conversations use, its subagents' and threads' too, and tells the server. It runs in every
// session, where an error nobody catches ends the chat's whole process: each way in here catches its own.
import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	reportError,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	type Cursor,
	defineExtension,
	GenerationTask,
	hook,
	LiveDoc,
	UsageDoc,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	HeldThings,
	type Holding,
	type InterfaceHeld,
	type OpenHarness,
	SessionHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { tokensIn } from "../shared/figures.ts";
import { isPlan } from "../shared/subscriptions.ts";
import { type Ledger, sum, usedOf } from "./ledger.ts";
import { Answered, type ByProvider, Meter, type Said } from "./own.ts";
import { barPlugin } from "./plugin.ts";
import { SOURCES } from "./sources.ts";

type Live = { generation?: { message?: { content?: readonly Record<string, unknown>[] } } };

const OFTEN = 1_000;
/** After a report that didn't arrive. */
const LATER = 30_000;
/** Conversations read in one go, so that the first count never holds up the chat for long. */
const PAGE = 32;

export default defineFacet((host) => {
	contribute(host, barPlugin.id("meter"), (part) => {
		const { session, host: server } = part.registry(WorkerRuntime).value;
		const harness = part.registry(SessionHarness);
		const held = part.registry(HeldThings);
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: barPlugin.id("answered"),
				hooks: [
					hook(GenerationTask, {
						// A refused answer too: it may be the limit that refused it. Nothing here holds the answer up or fails it.
						afterResponse: ({ provider }, api) => {
							if (!Object.hasOwn(SOURCES, provider)) return;
							const tell = async () => {
								// The message names the service, the agent its provider here.
								const thing = (await api.agent(BACKGROUND_CONTEXT)).model?.provider as ThingId | undefined;
								if (thing !== undefined)
									await server.root(
										async (root) => (await root.get(Answered, { session })).answered({ thing }, root),
										BACKGROUND_CONTEXT,
									);
							};
							// biome-ignore lint/plugin/silent-catch: one that gets lost is made good by the next answer, and the server may be loading anew.
							tell().catch(() => {});
						},
					}),
				],
			}),
		]);
		part.onLive(async (ctx) => {
			const say = (said: Said) =>
				server.root(async (root) => void (await (await root.get(Meter, { session })).say(said, root)), ctx);
			let stop = () => {};
			const attach = () => {
				try {
					stop();
					stop = () => {};
					if (harness.value !== undefined) stop = follow(harness.value, () => loginsOf(held.value), say, ctx);
				} catch (error) {
					reportError("bar: following what this session uses", error, ctx);
				}
			};
			try {
				const watch = await harness.watch(ctx);
				watch.start(async () => attach());
				attach();
				await watch.closed;
			} catch (error) {
				if (!ctx.abortSignal?.aborted) reportError("bar: following this session", error, ctx);
			} finally {
				stop();
			}
		});
	});
});

type Login = { readonly thing: string; readonly type: string; readonly plan: boolean };

function follow(
	{ durable }: OpenHarness,
	logins: () => readonly Login[],
	say: (said: Said) => Promise<void>,
	ctx: Context,
): () => void {
	const ledgers = new Map<unknown, Ledger>();
	const writing = new Map<unknown, Live>();
	let last = "";
	let timer: ReturnType<typeof setTimeout> | undefined;
	let sending = false;
	let changed = false;
	let failing = false;
	let stopped = false;
	let whole = false;

	/** Tells of an error once, until a report got through: what fails here may fail with every word of an answer. */
	const failed = (error: unknown) => {
		if (!failing && !stopped) reportError("bar: what this session used", error, ctx);
		failing = true;
	};
	/** What was there before: the ledger is stored with the session, whenever this plugin came. */
	const readBefore = async () => {
		for (let cursor: Cursor | undefined; ; ) {
			cursor = await durable.commit(async (tx) => {
				const found = await tx.scanConversations({}, PAGE, cursor);
				// A document of a transaction ends with it: a copy stays.
				for (const { id } of found.items)
					ledgers.set(id, JSON.parse(JSON.stringify(await tx.doc(UsageDoc, id))) as Ledger);
				return found.next;
			}, ctx);
			if (cursor === undefined || stopped) return;
		}
	};
	const soon = (delay = OFTEN) => {
		changed = true;
		if (!sending && !stopped) timer ??= setTimeout(() => void send(), delay);
	};
	const send = async () => {
		timer = undefined;
		changed = false;
		sending = true;
		let arrived = true;
		try {
			// A part of the sum would take the place of all of it.
			if (!whole) await readBefore();
			if (stopped) return;
			whole = true;
			const known = logins();
			const at = Date.now();
			const said = {
				used: sum([...ledgers.values()].flatMap((ledger) => usedOf(ledger, (named) => providerOf(named, known)))),
				writing: [...writing.values()].reduce((all, live) => all + tokensOf(live), 0),
			};
			const now = JSON.stringify(said);
			if (now !== last) await say({ ...said, at });
			last = now;
			failing = false;
		} catch (error) {
			arrived = false;
			failed(error);
		}
		sending = false;
		if (changed || !arrived) soon(arrived ? OFTEN : LATER);
	};

	const { detach } = durable.observeCommits({
		advance: ({ changes }) => {
			// A throw would end the following for good.
			try {
				for (const change of changes) {
					if (change.type !== "document" || change.kind !== "change") continue;
					if (change.record.kind === UsageDoc.definition.kind)
						ledgers.set(change.conversationId, change.value as unknown as Ledger);
					else if (change.record.kind === LiveDoc.definition.kind) {
						const live = change.value as Live;
						if (live.generation !== undefined) writing.set(change.conversationId, live);
						else if (!writing.delete(change.conversationId)) continue;
					} else continue;
					soon();
				}
			} catch (error) {
				failed(error);
				// It missed something: all is read again.
				whole = false;
				soon(LATER);
			}
		},
		end: () => {},
	});
	soon(0);
	return () => {
		stopped = true;
		clearTimeout(timer);
		detach();
	};
}

/** An answer under way has no count of its own. */
const tokensOf = ({ generation }: Live) =>
	tokensIn(
		(generation?.message?.content ?? []).reduce(
			(all, part) =>
				all + String(part.text ?? part.thinking ?? (part.arguments ? JSON.stringify(part.arguments) : "")).length,
			0,
		),
	);

/** The provider a ledger names by its type, or by its thing's id where a request failed before it was sent. */
function providerOf(named: string, logins: readonly Login[]): Pick<ByProvider[number], "provider" | "plan"> {
	const found = logins.filter(({ thing, type }) => thing === named || type === named);
	// Two logins of one type can't be told apart: then it is a subscription only if both are.
	const plan = found.length === 0 ? "" : found.every((login) => login.plan) ? "yes" : "no";
	return { provider: found[0]?.type ?? named, plan };
}

/** The logins of the session's model providers that answer now. */
const loginsOf = (holding: Holding | null | undefined): readonly Login[] =>
	[...(holding?.things.values() ?? [])]
		.flat()
		.filter((held) => held.implements === ModelProvider.name)
		.map((held) => held as unknown as InterfaceHeld<typeof ModelProvider>)
		.filter(({ ref }) => ref.state.value.kind === "live")
		.map(({ ref, thing }) => ({
			thing,
			type: ref.info.value.providerType,
			plan: isPlan(ref.info.value),
		}));
