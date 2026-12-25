// What a provider's error says, in its own words: Pi Roam hands it on as it came, mostly `400: {"message":"…","type":"…"}`.

/** Where providers put the words, the best first: OpenRouter's `raw` is the provider's behind it. */
const FIELDS = ["raw", "message", "msg", "detail", "error_description", "error"];
/** More of a failure than this is folded. */
const LONG = 300;

/** Before a model's name, a provider's id: a name to nobody. */
const PROVIDER = /\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\//g;

/** What the connection's own codes mean. English, as what providers say. */
const CONNECTION: readonly (readonly [RegExp, string])[] = [
	[
		/\b(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)\b/,
		"The provider could not be reached.",
	],
	[/\b(?:ECONNRESET|EPIPE|UND_ERR_SOCKET)\b|^terminated$/, "The connection to the provider broke off."],
];

/** `raw` as a sentence on one line; as it is where none can be read out of it. */
export function failureWords(raw: string): string {
	const code = /^(?:Failed: )?([a-z]+(?:_[a-z]+)+)\.?$/.exec(raw.trim())?.[1];
	if (code !== undefined) return code.replaceAll("_", " ");
	// How a helper's report begins (Pi Roam's `plugins/subagents/outcome.ts`).
	const said = raw.replace(/^Failed: \w+\. /, "");
	return (fromPage(said) ?? fromJson(said) ?? CONNECTION.find(([code]) => code.test(said))?.[1] ?? said)
		.replace(PROVIDER, "")
		.replace(/`/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** The same, no longer than a few lines. */
export function failureStart(raw: string): string {
	const words = failureWords(raw);
	return words.length > LONG ? `${words.slice(0, LONG).trimEnd()}…` : words;
}

/** A proxy's error page: its title. */
const fromPage = (raw: string) =>
	/<(?:!doctype|html)\b/i.test(raw) ? /<title>\s*([^<]*[^<\s])\s*<\/title>/i.exec(raw)?.[1] : undefined;

function fromJson(raw: string): string | undefined {
	const start = raw.indexOf("{");
	if (start < 0) return undefined;
	for (const field of FIELDS) {
		const found = (inQuotes(field).exec(raw) ?? withoutEscapes(field).exec(raw))?.[1];
		if (!found?.trim()) continue;
		const inside = unescaped(found);
		const text = fromJson(inside) ?? inside;
		// Who said it, or what failed, stays; a bare status goes. So does what Pi Roam adds on a line of its own.
		const before = raw
			.slice(0, start)
			.replace(/(?:^|\s)\d{3}:?\s*$/, "")
			.replace(/[\s:]+$/, "");
		const after = /\}\s*\n([^{}"]+)$/.exec(raw)?.[1]?.trim() ?? "";
		const more = after === "" || after === text ? "" : `${/[.!?]$/.test(text) ? "" : "."} ${after}`;
		return `${before && `${before}: `}${text}${more}`;
	}
	return undefined;
}

const inQuotes = (field: string) => new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"(?=\\s*[,}\\]])`);
/** The same on a page that drew it as Markdown, which takes the backslashes before quotes away. */
const withoutEscapes = (field: string) => new RegExp(`"${field}"\\s*:\\s*"(.*?)"\\s*(?=,\\s*"|[}\\]])`, "s");

function unescaped(text: string): string {
	try {
		return JSON.parse(`"${text}"`) as string;
	} catch {
		return text;
	}
}
