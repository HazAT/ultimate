// One call of a function: the plan from the server, the input masked and cut to its length, the request to the model with
// the auth the server gives for it, its cost in the chat's own record, and how it ended back to the server.
import {
	type Ctx,
	type KindName,
	type PiRoamPrincipal,
	PluginError,
	type RegistryValue,
	type SessionId,
	type TableItem,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	type ClassifierAnswer,
	type ClassifierModel,
	type ClassifierQuestion,
	type Model,
	normalizeContext,
	recordUsage,
	type Usage,
} from "@earendil-works/pi-roam/v1/worker";
import type { Holding, InterfaceHeld, OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ModelProviderRequests } from "@earendil-works/pi-roam/v1/worker/providers";
import { mask } from "./mask.ts";
import { type Plan, Plans } from "./own.ts";
import { functionsPlugin } from "./plugin.ts";
import { RULES } from "./shipped.ts";

/** How long a call may take, in ms; it isn't tried again. */
const SLOW = 20_000;
/** How much of an input is sent, in characters. */
const SENT = 4_000;
/** How much a model without thinking may write, in tokens. */
const TOKENS = 1_000;

/** A call of a function on a session's worker. */
export type FunctionCall = {
	readonly name: string;
	/** What it is about: secrets are blanked, and only the start is sent. */
	readonly input: string;
	/** Whose cost it is, and whose provider counts for a Private session. */
	readonly conversation: ConversationKey;
	/** What the calling plugin adds to the function's prompt; never another's words, as those of `input` may be. */
	readonly about?: string;
};
export type FunctionAnswer =
	| { readonly kind: "text"; readonly text: string }
	| { readonly kind: "classify"; readonly answer: ClassifierAnswer };

type Asked = Omit<FunctionCall, "conversation"> & {
	readonly chat: string | undefined;
	/** Where its cost is noted. */
	readonly record: { readonly durable: OpenHarness["durable"]; readonly id: Parameters<typeof recordUsage>[1] };
};
type Around = {
	readonly session: SessionId;
	readonly held: RegistryValue<Holding | undefined | null>;
	readonly code: RegistryValue<ReadonlyMap<KindName, TableItem<ModelProviderRequests>>>;
};

/** What is sent of `input`: more than that is never looked at, as blanking a very long text takes long. */
function sent(input: string): string {
	const safe = mask(input.slice(0, SENT * 4));
	return input.length <= SENT && safe.length <= SENT ? safe : `${safe.slice(0, SENT)}\n[more was cut off]`;
}

export const asking =
	({ session, held, code }: Around) =>
	async ({ name, input, about, chat, record }: Asked, ctx: Ctx<PiRoamPrincipal>): Promise<FunctionAnswer> => {
		const plans = await ctx.get(Plans, { session });
		const plan = await plans.plan({ name, ...(chat === undefined ? {} : { chat: chat as never }) }, ctx);
		if (plan.kind === "refused") throw refusal(plan.why);
		const { provider, model } = plan.model;
		const slow = AbortSignal.timeout(SLOW);
		const signal = ctx.abortSignal === undefined ? slow : AbortSignal.any([slow, ctx.abortSignal]);
		const ended = (why: string | null) =>
			plans.ended({ kind: plan.kind, provider, model, why: why && sent(why).slice(0, 300) }, ctx);
		// Until the session has the model, a failure says nothing of it: other sessions may well get their answer.
		let isOfModel = false;
		try {
			const { answer, usage, key } = await request(plan, input, signal);
			await ended(null);
			if (usage !== undefined)
				await record.durable.commit((tx) => recordUsage(tx, record.id, "models", key, usage), ctx);
			return answer;
		} catch (error) {
			// The caller gave up, which says nothing of the model.
			ctx.abortSignal?.throwIfAborted();
			const why = slow.aborted ? `No answer within ${SLOW / 1000} seconds.` : wordsOf(error);
			if (isOfModel) await ended(why);
			throw refusal(why);
		}

		async function request(plan: Exclude<Plan, { kind: "refused" }>, input: string, signal: AbortSignal) {
			const bounded = withAbortSignal(signal, ctx);
			// Nothing is held yet in a session that was only just woken for this.
			const holds = await until(held, (now) => now !== undefined, bounded);
			const holding = [...(holds?.things.values() ?? [])]
				.flat()
				.find((each) => each.thing === provider && each.implements === ModelProvider.name) as
				| InterfaceHeld<typeof ModelProvider>
				| undefined;
			const requests = holding && code.value.get(holding.kind)?.value;
			const authorize = holding?.ref.authorize;
			if (requests === undefined || authorize === undefined)
				throw new Error("The model's provider is not offered to this session.");
			const models = await ctx.get(SessionModels, { workspace: session, agents: "own" });
			await until(models.complete, (complete) => complete, bounded);
			isOfModel = true;
			const [by, found, { auth, env }] = await Promise.all([
				requests.load(),
				models.definition!({ provider, model }, bounded),
				authorize({}, bounded),
			]);
			const place = { provider: by.id, ...(auth.baseUrl === undefined ? {} : { baseUrl: auth.baseUrl }) };
			const options = {
				signal,
				...(auth.apiKey === undefined ? {} : { apiKey: auth.apiKey }),
				...(auth.headers === undefined ? {} : { headers: auth.headers }),
				...(env === undefined ? {} : { env }),
			};
			if (plan.kind === "classify") {
				if (by.classify === undefined) throw new Error("The model's provider classifies nothing.");
				const asked = plan.question as ClassifierQuestion;
				const result = await by.classify(
					{ ...(found as unknown as ClassifierModel<string>), ...place },
					{ state: { input: sent(input) }, questions: { answer: asked } },
					options,
				);
				const { answer } = result.answers;
				if (result.stopReason !== "stop" || answer === undefined)
					throw new Error(result.errorMessage ?? "The model gave no answer.");
				return {
					answer: { kind: "classify", answer } as const,
					usage: result.usage as Usage | undefined,
					key: `${result.provider}/${result.model}`,
				};
			}
			const { thinking } = plan.model;
			const result = await by
				.streamSimple(
					{ ...(found as unknown as Model<string>), ...place },
					normalizeContext({
						systemPrompt: [plan.prompt, ...(about === undefined ? [] : [sent(about)]), RULES].join("\n\n"),
						messages: [{ role: "user", content: `<input>\n${sent(input)}\n</input>`, timestamp: Date.now() }],
					}),
					thinking === "off" ? { ...options, maxTokens: TOKENS } : { ...options, reasoning: thinking },
				)
				.result();
			if (result.stopReason === "error" || result.stopReason === "aborted")
				throw new Error(result.errorMessage ?? "The model gave no answer.");
			const said = result.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
			return {
				answer: { kind: "text", text: tidy(said, plan.max) } as const,
				usage: result.usage,
				key: `${result.provider}/${result.model}`,
			};
		}
	};

/** An answer as plain text of at most `max` characters: a short one is one line, without quotes or marks around it. */
function tidy(said: string, max: number): string {
	const plain = said.replace(/[^\P{C}\n\t]/gu, "").trim();
	const line =
		max > 200
			? plain
			: plain
					.replace(/\s+/g, " ")
					.replace(/^(["'`*]+)(.*)\1$/, "$2")
					.replace(/(?<!\.)\.$/, "");
	return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
}

const refusal = (why: string) => new PluginError(functionsPlugin.id("refused"), `functions: ${why}`);

function wordsOf(error: unknown): string {
	if (error instanceof PluginError && error.code === "pi.providers.needs-model")
		return "Its provider has an address, headers or models of its own, and functions can't use such a one yet.";
	return error instanceof Error ? error.message : String(error);
}
