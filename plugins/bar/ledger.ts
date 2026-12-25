// Durable's ledger of what a conversation used (`pi.usage`), summed by provider: from a running session and from its file.
import type { Used } from "./contract.ts";
import type { ByProvider } from "./own.ts";

type Bucket = { readonly [K in keyof Omit<Used, "cost">]?: unknown } & { readonly cost?: { readonly total?: unknown } };
export type Ledger = {
	readonly models?: Readonly<Record<string, Bucket>>;
	readonly tools?: Readonly<Record<string, Bucket>>;
};
type Provider = Pick<ByProvider[number], "provider" | "plan">;

const NOTHING: Used = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };

const add = (a: Used, b: Used): Used => ({
	input: a.input + b.input,
	output: a.output + b.output,
	cacheRead: a.cacheRead + b.cacheRead,
	cacheWrite: a.cacheWrite + b.cacheWrite,
	cost: a.cost + b.cost,
});

/** Several sums in one, a line per provider; a subscription only where every login known is one. */
export function sum(all: Iterable<ByProvider[number]>): ByProvider {
	const lines = new Map<string, ByProvider[number]>();
	for (const each of all) {
		const line = lines.get(each.provider);
		const plans = [line?.plan ?? "", each.plan];
		const plan = plans.includes("no") ? "no" : plans.includes("yes") ? "yes" : "";
		lines.set(each.provider, { ...each, plan, used: add(line?.used ?? NOTHING, each.used) });
	}
	return [...lines.values()];
}

/** What `ledger` has, each `<provider>/<model>` under what `named` says of its provider. */
export const usedOf = ({ models = {}, tools = {} }: Ledger, named: (provider: string) => Provider): ByProvider =>
	sum(
		[
			...Object.entries(models).map(([key, bucket]) => ({ ...named(key.split("/", 1)[0]!), used: count(bucket) })),
			...Object.values(tools).map((bucket) => ({ provider: "", plan: "" as const, used: count(bucket) })),
		].filter(({ used }) => Object.values(used).some((each) => each > 0)),
	);

const count = ({ input, output, cacheRead, cacheWrite, cost }: Bucket): Used => ({
	input: Math.round(real(input)),
	output: Math.round(real(output)),
	cacheRead: Math.round(real(cacheRead)),
	cacheWrite: Math.round(real(cacheWrite)),
	cost: real(cost?.total),
});

/** A provider may report nonsense: it counts as nothing. */
const real = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

export const outputOf = (used: ByProvider) => used.reduce((all, each) => all + each.used.output, 0);
