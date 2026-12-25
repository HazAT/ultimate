// Numbers, short and in the reader's language.

/** As `useMessages` says it: `undefined` is the browser's own. */
export type Locale = string | undefined;

/** "840", "8.2k", "82k", "1.0M". */
export function short(count: number, locale: Locale): string {
	const digits = (value: number, places: number) =>
		value.toLocaleString(locale, { minimumFractionDigits: places, maximumFractionDigits: places });
	if (count < 1000) return digits(count, 0);
	if (count < 10_000) return `${digits(count / 1000, 1)}k`;
	if (count < 1_000_000) return `${digits(count / 1000, 0)}k`;
	return `${digits(count / 1_000_000, count < 10_000_000 ? 1 : 0)}M`;
}

/**
 * About what providers count for a text of `chars` characters, as pi-ai estimates it (`utils/estimate.ts`), which Pi Roam
 * doesn't hand out.
 */
export const tokensIn = (chars: number) => Math.ceil(chars / 3.5);

/** An estimate: "~12k". */
export const about = (tokens: number, locale: Locale) => `~${short(tokens, locale)}`;

export const dollars = (cost: number, places: number, locale: Locale) =>
	cost.toLocaleString(locale, {
		style: "currency",
		currency: "USD",
		currencyDisplay: "narrowSymbol",
		minimumFractionDigits: places,
		maximumFractionDigits: places,
	});
