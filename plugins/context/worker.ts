// `Measured` on a session's worker: one follow per conversation of what Durable keeps of it, for everybody who reads it.
import { homedir } from "node:os";
import { type Context, defineFacet, invalid, unknown, until } from "@earendil-works/pi-roam/v1";
import { ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	AgentDoc,
	type AgentState,
	type AssistantMessage,
	admitBySessionAccess,
	type ConversationView,
	type EntryId,
	SystemEntry,
	UsageDoc,
	type UsageState,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	HeldThings,
	type Holding,
	type InterfaceHeld,
	SessionHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { tokensOf } from "../shared/context-size.ts";
import { promptOf } from "../shared/prompt.ts";
import { isPlan } from "../shared/subscriptions.ts";
import { Measured, type Now, type Spent } from "./contract.ts";
import { type Login, modelsOf } from "./figures.ts";
import { callerAt, messageAt, runAt, spentOf } from "./message-at.ts";
import { contextPlugin } from "./plugin.ts";
import { estimated } from "./prompt.ts";

const Followed = contextPlugin.local("followed", {
	version: 1,
	params: { conversation: ConversationKey },
	members: { now: unknown() },
});

/** What the context held right after it began anew at entry `head`. */
type Begun = { readonly head: EntryId; readonly tokens: number };

export default defineFacet((host) => {
	host.serve(Followed, ({ conversation }, self) => {
		const id = conversationId(conversation);
		const harness = self.registry(SessionHarness);
		const held = self.registry(HeldThings);
		self.retryOn(harness);
		const view = self.follow(harness, async (open, observer, ctx) =>
			(await open.durable.conversation(id, ctx)) === undefined
				? { value: null, detach: () => {} }
				: open.durable.observeConversation(id, observer, ctx),
		);
		const anew = self.derive([view], ([value]) => anewAt(value as ConversationView | null));
		const begun = self.writable<Begun | null>(null);
		self.on(anew, async ({ value: head }, ctx) => {
			const found = head === null ? undefined : await harness.value?.durable.conversation(id, ctx);
			if (head === null || found === undefined) return begun.set(null);
			const { items } = await found.entries({ maxEntryId: (head - 1) as EntryId }, 1, undefined, ctx);
			const before = items[0] === undefined ? [] : (await found.context(ctx, { at: items[0].id })).messages;
			const { messages } = await found.context(ctx, { at: head });
			begun.set({ head, tokens: estimated(before, messages) });
		});
		const logins = self.writable(loginsOf(held.value));
		let stop = () => {};
		self.on(held, ({ value }) => {
			// A provider signed in another way stays the same reference: its `info` is followed too.
			const read = () => {
				stop();
				logins.set(loginsOf(value));
				stop = againWhen(
					providersOf(value).map(({ ref }) => ref.info),
					isPlan,
				)(read);
			};
			read();
		});
		self.onLive((ctx) => ctx.abortSignal?.addEventListener("abort", () => stop(), { once: true }));
		const now = keeping();
		return {
			now: self.derive([view, begun, logins], ([value, since, known]) =>
				now(value as ConversationView | null, since, known),
			),
		};
	});
	host.serve(
		Measured,
		({ conversation }, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const followed = self.get(Followed, { conversation });
			const open = async (ctx: Context) => {
				const session = await until(harness, (found) => found !== undefined, ctx);
				const found = await session!.durable.conversation(conversationId(conversation), ctx);
				if (found === undefined) throw invalid("args", `context: no conversation ${conversation} here`);
				return found;
			};
			return {
				now: () => self.derive([followed.now], ([value]) => value as Now | null),
				message: async ({ entry }, ctx: Context) => messageAt(await open(ctx), entry as EntryId, ctx),
				run: async ({ after }, ctx: Context) => runAt(await open(ctx), after as EntryId, ctx),
				caller: async ({ toolCall, after }, ctx: Context) =>
					callerAt(await open(ctx), toolCall, after as EntryId, ctx),
				prompt: async (_args: object, ctx: Context) => {
					const found = await open(ctx);
					const { head, entries, messages } = await found.context(ctx);
					// Begun anew, the whole prompt comes with the next request: what was kept has only its last changes.
					const whole = head === undefined || entries.some((entry) => SystemEntry.is(entry) && entry.id > head.id);
					return promptOf(whole ? messages : [], messages, homedir());
				},
			};
		},
		// A page from before `caller` asks only for what version 3 had.
		{ admit: admitBySessionAccess(Measured), accepts: { 3: {} } },
	);
});

/** Where the context began anew, while no answer has measured it since. */
function anewAt(view: ConversationView | null): EntryId | null {
	if (view === null || tokensOf(view) !== null) return null;
	return view.entries.findLast(({ head }) => head !== undefined)?.id ?? null;
}

/** `nowOf`, the same value again while nothing it rests on changed: a view comes with every streamed word. */
function keeping() {
	let from: readonly unknown[] = [];
	let shown: Now | null = null;
	return (view: ConversationView | null, begun: Begun | null, logins: readonly Login[]) => {
		const next = [
			view?.entries,
			view?.docs[AgentDoc.definition.kind],
			view?.docs[UsageDoc.definition.kind],
			begun,
			logins,
		];
		if (from.length === 0 || next.some((value, at) => value !== from[at])) shown = view && nowOf(view, begun, logins);
		from = next;
		return shown;
	};
}

function nowOf(view: ConversationView, begun: Begun | null, logins: readonly Login[]): Now {
	const agent = view.docs[AgentDoc.definition.kind] as unknown as AgentState | undefined;
	const usage = view.docs[UsageDoc.definition.kind] as unknown as UsageState | undefined;
	return {
		size: sizeOf(view, begun),
		model: agent?.model
			? { provider: agent.model.provider, model: agent.model.modelId, thinking: agent.thinkingLevel ?? "" }
			: null,
		answered: answeredOf(view),
		last: lastOf(view),
		models: modelsOf(
			Object.entries(usage?.models ?? {}).map(([key, used]) => ({ key, spent: spentOf(used) })),
			logins,
		),
		tools: Object.entries(usage?.tools ?? {}).map(([name, spent]) => ({ name, spent: spentOf(spent) })),
		logins: [...logins],
	};
}

function sizeOf(view: ConversationView, begun: Begun | null): Now["size"] {
	const tokens = tokensOf(view);
	if (typeof tokens === "number") return { tokens, about: false };
	if (tokens === null)
		return begun !== null && begun.head === anewAt(view) ? { tokens: begun.tokens, about: true } : null;
	// Nothing was answered yet, or only further back than the view reaches.
	return view.before === undefined ? { tokens: 0, about: false } : null;
}

function lastOf({ entries }: ConversationView): Spent | null {
	for (const { model } of entries.toReversed()) {
		const answer = model?.findLast(
			(message): message is AssistantMessage =>
				message.role === "assistant" &&
				message.usage.input + message.usage.cacheRead + message.usage.cacheWrite > 0,
		);
		if (answer !== undefined) return spentOf(answer.usage);
	}
	return null;
}

/** The newest answer that reached its provider: the model and level that `model` is told from, while they differ. */
function answeredOf({ entries }: ConversationView): Now["answered"] {
	for (const { model } of entries.toReversed()) {
		const answer = model?.findLast(
			(message): message is AssistantMessage =>
				message.role === "assistant" &&
				message.usage.input + message.usage.cacheRead + message.usage.cacheWrite > 0,
		);
		if (answer !== undefined)
			return {
				key: `${answer.provider}/${answer.model}`,
				thinking: answer.thinkingLevel ?? answer.providerThinkingLevel ?? "",
			};
	}
	return null;
}

/** The session's model providers that answer now. */
const providersOf = (holding: Holding | null | undefined) =>
	[...(holding?.things.values() ?? [])]
		.flat()
		.filter((held) => held.implements === ModelProvider.name)
		.map((held) => held as unknown as InterfaceHeld<typeof ModelProvider>)
		.filter(({ ref }) => ref.state.value.kind === "live");

const loginsOf = (holding: Holding | null | undefined): readonly Login[] =>
	providersOf(holding).map(({ ref, thing }) => ({
		thing,
		type: ref.info.value.providerType,
		plan: isPlan(ref.info.value),
	}));
