// The model that answers Ultimate's functions until a person chooses: a small one through Radius where it is connected,
// else through OpenAI Codex, though the chats go elsewhere; else one of the provider and company of the model new sessions
// start with, which gets no company more than those chats do.
import { idOf, type PersonId, until, type WorkspaceId, withAbortSignal, withTicks } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	builtInKindOf,
	CompatibleKind,
	type ModelInfo,
	NO_CONFIG,
	type ProviderId,
	type ProviderRows,
	SessionModels,
} from "@earendil-works/pi-roam/v1/providers";
import { RadiusModels } from "@earendil-works/pi-roam/v1/radius";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { ClaudeModels } from "../claude-code/contract.ts";
import { FirstClassifier, FirstModel } from "../functions/contract.server.ts";
import { FunctionsKind } from "../functions/contract.ts";
import { thingIn } from "../shared/things.ts";
import type { Chosen } from "./contract.ts";
import { as, defaultsIn, type Host, type Root } from "./roots.ts";

/** A family of small models, by how their ids end. */
const family = (end: string) => new RegExp(`(?:^|[-./])${end}(?:-\\d{4,8})?$`, "i");
const HAIKU = family("haiku-\\d+(?:[-.]\\d{1,2})?");
const LUNA = family("luna");
/** The first one a provider has counts. */
const FAMILIES = [HAIKU, LUNA, ...["flash-lite", "flash", "nano", "mini"].map(family)];

const kindsOf = (...types: string[]) => types.map((type) => builtInKindOf(type)?.name as string | undefined);
const CODEX = kindsOf("openai-codex");
/** By its sign-in for this whole Pi, or by a key. */
const RADIUS = [RadiusModels.name as string, ...kindsOf("radius")];

/** The providers that offer only their own company's models, and answer them themselves. */
const OWN: ReadonlySet<string | undefined> = new Set([
	ClaudeModels.name,
	...CODEX,
	...kindsOf("anthropic", "openai", "google", "deepseek", "ant-ling"),
	...["", "-token-plan-ams", "-token-plan-cn", "-token-plan-sgp"].flatMap((plan) => kindsOf(`xiaomi${plan}`)),
]);

/**
 * How the companies name their models elsewhere, with or without themselves in front. Only those that nobody else gives
 * out: an open model, `gpt-oss` too, is answered by whoever runs it.
 */
const COMPANIES = {
	claude: /^(?:~?anthropic\/|(?:[\w-]+\.)?anthropic\.)?claude-/,
	gpt: /^(?:~?openai\/|(?:[\w-]+\.)?openai\.)?gpt-(?!oss)/,
	gemini: /^(?:~?google\/)?gemini-/,
};

/** Those of `models` that `kind`'s provider surely passes on to the same company as `chat`; none where that can't be told. */
function sameCompany(kind: string, chat: string, models: readonly ModelInfo[]): readonly ModelInfo[] {
	if (OWN.has(kind)) return models;
	const company = Object.values(COMPANIES).find((names) => names.test(chat));
	return company === undefined ? [] : models.filter(({ model }) => company.test(model));
}

/** The small ones among `models`, the best first: by family, then the cheapest, then the newest. */
function smallOnes(models: readonly ModelInfo[], families = FAMILIES): ModelInfo[] {
	const price = ({ cost }: ModelInfo) => cost.input + cost.output;
	return families.flatMap((family) =>
		models
			.filter(({ model }) => family.test(model))
			.sort((a, b) => price(a) - price(b) || b.model.localeCompare(a.model, "en", { numeric: true })),
	);
}

/**
 * Chooses the functions' model where nobody has yet, and anew where the setup's own choice is of a provider that is gone.
 * `none`: none of the three has a fitting one; `null`: it left what there is.
 */
export async function setSmall(
	pi: WorkspaceId,
	owner: PersonId,
	host: Host,
	root: Root,
): Promise<Chosen | "none" | null> {
	const row = await thingIn(pi, FunctionsKind.name, root);
	const thing = row && idOf(FunctionsKind, row);
	const chat = (await defaultsIn(pi, root))?.defaults.model;
	// `ultimate.functions` is off, or no model is chosen for new sessions: later.
	if (thing === undefined || !chat) return null;
	const first = await root.get(FirstModel, { thing });
	const functions = withTicks(await root.get(FunctionsKind.contract, { workspace: pi, thing }), "read")!;
	const now = functions.settings.value.model;
	const offered = await root.get(SessionModels, { workspace: pi, agents: "new" });
	if (first.by.value === "person") return null;
	if (now !== null && (first.by.value === "nobody" || offered.providers.value.includes(now.provider))) return null;
	const things = await root.get(Things, {});
	const rows: (ProviderRows & { readonly kind: string | null })[] = [];
	// The nearest first.
	for (const row of (await offered.list!({}, root)).toReversed()) {
		const kind = await things.kindOf({ thing: row.provider }, root);
		const isComing = row.models.length === 0 && kind === RadiusModels.name;
		rows.push({ ...row, kind, ...(isComing && { models: await radiusModels(row.provider, pi, root) }) });
	}
	const own = rows.find((each) => each.provider === chat.provider);
	const isGpt = COMPANIES.gpt.test(chat.model) || [...CODEX, ...kindsOf("openai")].includes(own?.kind ?? "");
	const candidates = [
		...rows
			.filter(({ kind }) => RADIUS.includes(kind ?? ""))
			.map((row) => ({ row, families: [isGpt ? LUNA : HAIKU] })),
		...rows.filter(({ kind }) => CODEX.includes(kind ?? "")).map((row) => ({ row, families: [LUNA] })),
		...(own?.kind
			? [{ row: { ...own, models: sameCompany(own.kind, chat.model, own.models) }, families: FAMILIES }]
			: []),
	];
	for (const { row, families } of candidates) {
		const { provider, kind } = row;
		const small = smallOnes(row.models, families);
		if (small.length === 0 || !(await as(owner, host, root, (as) => answers(provider, kind!, pi, as)))) continue;
		for (const { model } of small) {
			// One that always thinks is slow and may spend its few tokens on that.
			const { thinkingLevelMap: levels } = (await offered.definition!({ provider, model }, root)) as {
				readonly thinkingLevelMap?: { readonly off?: string | null };
			};
			if (levels?.off === null) continue;
			const choice: ModelChoice = { provider, model, thinking: "off" };
			return (await first.offer({ model: choice, instead: now }, root)) ? { provider, model, instead: false } : null;
		}
	}
	// The chats' provider is gone, or its models are still loading: later.
	if (own === undefined || own.models.length === 0) return null;
	if (now === null) return "none";
	// Its own choice goes with the provider: not while that only fails, and not where a person chose meanwhile.
	const isRemoved = (await things.kindOf({ thing: now.provider }, root)) === null;
	return isRemoved && (await first.offer({ model: null, instead: now }, root)) ? "none" : null;
}

/** The classifier Ultimate starts with: Radius's decision model. */
const JEV = "jev";

/**
 * Chooses the classifier where there is none and no person ever chose one: Jev, where Radius offers it to new sessions.
 * Answers the model it set, or `null`.
 */
export async function setClassifier(pi: WorkspaceId, root: Root): Promise<string | null> {
	const row = await thingIn(pi, FunctionsKind.name, root);
	const thing = row && idOf(FunctionsKind, row);
	if (thing === undefined) return null;
	const functions = withTicks(await root.get(FunctionsKind.contract, { workspace: pi, thing }), "read")!;
	if (functions.settings.value.classifier !== null) return null;
	const offered = await root.get(SessionModels, { workspace: pi, agents: "new" });
	if (!offered.complete.value) return null;
	const things = await root.get(Things, {});
	for (const { provider, models } of await withTicks(offered, "worker")!.typed({ type: "classifier" }, root)) {
		if (!models.some(({ model }) => model === JEV)) continue;
		if (!RADIUS.includes((await things.kindOf({ thing: provider }, root)) ?? "")) continue;
		const first = await root.get(FirstClassifier, { thing });
		return (await first.offer({ classifier: { provider, model: JEV as never } }, root)) ? JEV : null;
	}
	return null;
}

/** How long a Radius that was just connected may take to list its models, in ms: nothing tells the setup when they come. */
const LISTED = 30_000;

/** Radius's models, awaited while this Pi is signed in to it; signed out, it stays offered without any. */
async function radiusModels(provider: ProviderId, pi: WorkspaceId, root: Root): Promise<ModelInfo[]> {
	const { info, models } = await root.get(RadiusModels.contract, { workspace: pi, thing: provider as never });
	if (info.value.status !== "signedIn") return [];
	const bounded = withAbortSignal(AbortSignal.timeout(LISTED), root);
	try {
		return [...(await until(models, ({ rows }) => rows.length > 0, bounded)).rows];
	} catch {
		root.abortSignal?.throwIfAborted();
		return [];
	}
}

/** Whether functions can use `provider`: not with an address, headers or models of its own. */
async function answers(provider: ProviderId, kind: string, pi: WorkspaceId, as: Root): Promise<boolean> {
	if (kind === CompatibleKind.name) return false;
	const BuiltIn = builtInKindOf(kind.slice(kind.lastIndexOf(".") + 1));
	// Another plugin's, such as Radius or Claude Code, has no such configuration.
	if (BuiltIn?.name !== kind) return true;
	const held = await as.get(BuiltIn.contract, { workspace: pi, thing: provider as never });
	return withTicks(held, "configure")?.config.value.revision === NO_CONFIG;
}
