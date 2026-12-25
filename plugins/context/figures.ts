// The sums of what was used, and how the figures are written in the reader's language.
import { dollars, type Locale } from "../shared/figures.ts";
import type { Now, Spent } from "./contract.ts";

export { dollars, type Locale, short } from "../shared/figures.ts";

export const whole = (count: number, locale: Locale) => count.toLocaleString(locale);

/** "41.2%". */
export const percent = (share: number, locale: Locale) =>
	share.toLocaleString(locale, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** As short as it still says something, for a phone: "0.5%", "42%". */
export const roughPercent = (share: number, locale: Locale) =>
	share.toLocaleString(locale, { style: "percent", maximumFractionDigits: share < 0.0995 ? 1 : 0 });

/** The same for a cost: "$0.004", "$0.46", "$13". */
export const roughDollars = (cost: number, locale: Locale) =>
	dollars(cost, cost < 0.00995 ? 3 : cost < 9.995 ? 2 : 0, locale);

/** A cost with `places` decimals while it is small; from a dollar on, cents say enough. */
export const price = (cost: number, places: number, locale: Locale) => dollars(cost, cost < 1 ? places : 2, locale);

export const NOTHING: Spent = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };

export const sum = (spent: readonly Spent[]): Spent =>
	spent.reduce(
		(all, one) => ({
			input: all.input + one.input,
			output: all.output + one.output,
			cacheRead: all.cacheRead + one.cacheRead,
			cacheWrite: all.cacheWrite + one.cacheWrite,
			cost: all.cost + one.cost,
		}),
		NOTHING,
	);

/** What it cost: what a subscription covers, and what is paid. */
export function costOf({ models, tools }: Pick<Now, "models" | "tools">): {
	readonly plan: number;
	readonly paid: number;
	readonly onPlan: boolean;
} {
	const cost = (rows: readonly { readonly spent: Spent }[]) => sum(rows.map(({ spent }) => spent)).cost;
	const covered = models.filter(({ plan }) => plan);
	return {
		plan: cost(covered),
		paid: cost([...models.filter(({ plan }) => !plan), ...tools]),
		onPlan: covered.length > 0,
	};
}

/** The share of a request's prompt that came from the cache. */
export function cacheShare({ input, cacheRead, cacheWrite }: Spent): number | undefined {
	const prompt = input + cacheRead + cacheWrite;
	return prompt === 0 ? undefined : cacheRead / prompt;
}

export type Login = Now["logins"][number];

/**
 * What each model used. The ledger names one `<provider>/<model>`, where a model's id may have a slash of its own: by the
 * provider's type, or by its thing's id where a request failed before it was sent, so one model can stand there twice.
 */
export function modelsOf(
	used: readonly { readonly key: string; readonly spent: Spent }[],
	logins: readonly Login[],
): Now["models"] {
	const models = new Map<string, Now["models"][number]>();
	for (const { key, spent } of used) {
		const named = modelOf(key, logins);
		const before = models.get(`${named.provider}/${named.model}`)?.spent;
		models.set(`${named.provider}/${named.model}`, {
			...named,
			spent: sum([...(before === undefined ? [] : [before]), spent]),
		});
	}
	return [...models.values()].filter(({ spent }) => Object.values(spent).some((count) => count > 0));
}

/** The model of a ledger's `key`. */
export function modelOf(key: string, logins: readonly Login[]) {
	const cut = key.indexOf("/");
	const named = key.slice(0, cut);
	const found = logins.filter(({ thing, type }) => thing === named || type === named);
	return {
		provider: found[0]?.thing ?? named,
		model: key.slice(cut + 1),
		// Two logins of one type can't be told apart: then it is a plan only if both are.
		plan: found.length > 0 && found.every(({ plan }) => plan),
	};
}
