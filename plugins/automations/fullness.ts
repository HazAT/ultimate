// How full the context of the session's main conversation is, told to the server on its worker: by the same rule as
// the context bar under the message box (`../shared/context-size.ts`).
import { type Context, type NativeWatchable, reportError, type SessionId, sleep } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	type CompactionPolicy,
	type ConversationView,
	chord,
	DEFAULT_COMPACTION_POLICY,
} from "@earendil-works/pi-roam/v1/worker";
import type {
	KnownSettings,
	OpenHarness,
	RunSettings,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { tokensOf } from "../shared/context-size.ts";
import { unlessEnded } from "../shared/errors.ts";
import { followWindows, type Windows } from "../shared/windows.ts";
import { askedAtIn } from "./by-self.ts";
import type { Fullness } from "./contract.ts";
import { ListOf } from "./own.ts";

type Sources = {
	readonly session: SessionId;
	readonly harness: NativeWatchable<OpenHarness | undefined>;
	readonly settings: NativeWatchable<SessionSettings | undefined | null>;
	readonly run: { readonly value: RunSettings };
};

/** How long after a failure the server is told again, in ms. */
const AGAIN_MS = 5_000;

/** Tells the server how full the context is, now and after each change, until `context` (a harness effect's) ends. */
export function followFullness({ session, harness, settings, run }: Sources, context: Context): void {
	let windows: Windows = new Map();
	let view: ConversationView | undefined;
	let detach = () => {};
	let followed: string | undefined;
	let told = "";
	let telling = false;

	const now = (): Fullness | undefined => {
		const known = settings.value;
		const tokens = view && tokensOf(view);
		if (!known?.known || tokens === undefined) return undefined;
		const model = known.conversations.get(known.main)?.model ?? known.model;
		const key = `${model?.provider}/${model?.model}`;
		const window = windows.get(key);
		if (window === undefined) return undefined;
		const { enabled, reserveTokens } = policyOf(key, known, run.value);
		// @ultimate's own conversation starts afresh at the blocking line alone: it declines one in the background.
		const compactsAt = enabled ? Math.max(0, window - reserveTokens) : null;
		return { tokens, window, compactsAt, askedAt: askedAtIn(view!, model?.model) };
	};
	/** One at a time, the newest last. */
	const tell = async () => {
		if (telling) return;
		telling = true;
		try {
			for (;;) {
				const fullness = now();
				const next = JSON.stringify(fullness);
				if (context.abortSignal?.aborted || fullness === undefined || next === told) return;
				try {
					await chord(async (ctx) => {
						const list = await ctx.get(ListOf, { session });
						if (told === "") await list.nudge({}, ctx);
						await list.measured(fullness, ctx);
					}, context);
					told = next;
				} catch (error) {
					if (context.abortSignal?.aborted) return;
					reportError("automations: telling how full the context is; tried again", error, context);
					await sleep(AGAIN_MS, context).catch(unlessEnded(context));
				}
			}
		} finally {
			telling = false;
		}
	};
	const look = () => void tell();
	const attach = async () => {
		const known = settings.value;
		const open = harness.value;
		if (!known?.known || open === undefined || open.closing || followed === known.main) return;
		const main = known.main;
		followed = main;
		view = undefined;
		detach();
		detach = () => {};
		const observer = {
			// Called inside the commit: only noted there.
			advance: (call: { readonly kind: string; readonly value?: ConversationView }) => {
				if (followed !== main) return;
				view = call.value ?? view;
				queueMicrotask(look);
			},
			end: () => {
				if (followed === main) followed = undefined;
			},
		};
		const seen = await open.durable.observeConversation(conversationId(main), observer, context);
		// Another one became the main conversation meanwhile.
		if (context.abortSignal?.aborted || followed !== main) return seen.detach();
		detach = seen.detach;
		view ??= seen.value;
		look();
	};
	const failed = (error: unknown) => {
		if (!context.abortSignal?.aborted) reportError("automations: following how full the context is", error, context);
	};
	const attached = () => void attach().then(look).catch(failed);

	followWindows(session, context, (offered) => {
		windows = offered;
		look();
	});
	for (const source of [harness, settings] as readonly NativeWatchable<unknown>[])
		void source
			.watch(context)
			.then((watch) => watch.start(async () => attached()))
			.catch(failed);
	context.abortSignal?.addEventListener("abort", () => detach(), { once: true });
	attached();
}

/** When model `key` compacts in the main conversation, by the order of Durable's `compactionPolicy`, which isn't handed out either. */
function policyOf(key: string, { conversations, main }: KnownSettings, { compaction }: RunSettings): CompactionPolicy {
	const own = conversations.get(main)?.compaction ?? undefined;
	const policy = {
		...DEFAULT_COMPACTION_POLICY,
		...compaction,
		...own,
		...compaction?.modelOverrides?.[key],
		...own?.modelOverrides?.[key],
	};
	return own?.enabled === false && own.modelOverrides?.[key]?.enabled === undefined
		? { ...policy, enabled: false }
		: policy;
}
