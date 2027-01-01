// The services that tell how much of a plan is used when they are asked: where, with what of the sign-in, and how their
// answer reads. One more service is one more entry here and its name in `limits.tsx`. Claude Code isn't among them: its
// answers carry the figures.
import { epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import type { RequestAuth } from "@earendil-works/pi-roam/v1/providers";
import type { Limit } from "./contract.ts";

export type Told = { readonly plan: string; readonly limits: Limit[] };

type Source = {
	readonly url: string;
	/** `undefined`: this sign-in has nothing to ask with. */
	readonly headers: (auth: RequestAuth["auth"]) => Record<string, string> | undefined;
	/** Whose plan it is, to show one plan once; `undefined`: the sign-in doesn't say. */
	readonly account: (auth: RequestAuth["auth"]) => string | undefined;
	/** `undefined`: the answer names no limit. */
	readonly read: (answer: unknown) => Told | undefined;
};

/** By provider type. Neither address is documented for others, so either may change or refuse. */
export const SOURCES: Readonly<Record<string, Source>> = {
	// As the Codex command asks for its `/status`.
	"openai-codex": {
		url: "https://chatgpt.com/backend-api/wham/usage",
		headers: ({ apiKey }) => {
			const account = apiKey && accountIn(apiKey);
			return account
				? { authorization: `Bearer ${apiKey}`, "chatgpt-account-id": account, originator: "pi" }
				: undefined;
		},
		account: ({ apiKey }) => apiKey && accountIn(apiKey),
		read: codex,
	},
	// As the coding agents ask that Google lets use the plan.
	"google-ai-ultra": {
		url: "https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota",
		headers: ({ headers }) => {
			const authorization = headers?.Authorization;
			return authorization ? { authorization } : undefined;
		},
		account: () => undefined,
		read: google,
	},
};

/**
 * By provider type: plans whose service tells nobody how much is used. OpenAI's "Sign in with ChatGPT" sends its token
 * to the public API alone, which names no such address, and asks apps to point to ChatGPT's settings instead.
 */
export const UNTOLD: ReadonlySet<string> = new Set(["openai"]);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const share = (percent: number) => Math.min(1, Math.max(0, percent / 100));

/** `ms` as a time, if it can be one: a page can't write any other. */
const timeOf = (ms: number) => (ms > 0 && !Number.isNaN(new Date(ms).getTime()) ? epochOf(Math.round(ms)) : NO_TIME);

/** The ChatGPT account a token is for, as pi-ai reads it for each request. */
function accountIn(token: string): string | undefined {
	// biome-ignore lint/plugin/empty-fallback: a token that can't be read names no account; the parser's error would quote it.
	try {
		const claims: unknown = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString());
		const auth = isObject(claims) ? claims["https://api.openai.com/auth"] : undefined;
		const id = isObject(auth) ? auth.chatgpt_account_id : undefined;
		return typeof id === "string" && /^[\w-]+$/.test(id) ? id : undefined;
	} catch {
		return undefined;
	}
}

function codex(answer: unknown): Told | undefined {
	if (!isObject(answer)) return undefined;
	const { plan_type: plan, additional_rate_limits: more } = answer;
	const limits = windowsOf(answer.rate_limit, "");
	// Models with limits of their own, once they are used at all.
	for (const each of Array.isArray(more) ? more.slice(0, 10) : [])
		if (isObject(each) && typeof each.limit_name === "string")
			limits.push(...windowsOf(each.rate_limit, `:${each.limit_name.slice(0, 40)}`).filter(({ used }) => used > 0));
	return limits.length === 0 ? undefined : { plan: typeof plan === "string" ? plan.slice(0, 40) : "", limits };
}

function windowsOf(limit: unknown, of: string): Limit[] {
	if (!isObject(limit)) return [];
	return [limit.primary_window, limit.secondary_window].flatMap((window) => {
		if (!isObject(window) || !isNumber(window.used_percent)) return [];
		const { used_percent: used, limit_window_seconds: seconds, reset_at: at } = window;
		return [
			{
				name: `${lengthOf(seconds)}${of}`,
				used: share(used),
				reached: used >= 100,
				resetsAt: isNumber(at) ? timeOf(at * 1000) : NO_TIME,
			},
		];
	});
}

const HOUR = 3600;
const DAY = 24 * HOUR;

/** A window's name by its length: "five_hour" and "seven_day" as Claude Code calls them, "month", else "3_hours" or "2_days". */
function lengthOf(seconds: unknown): string {
	if (!isNumber(seconds) || seconds <= 0) return "limit";
	if (seconds === 5 * HOUR) return "five_hour";
	if (seconds === 7 * DAY) return "seven_day";
	const days = Math.round(seconds / DAY);
	if (days >= 28 && days <= 31) return "month";
	return seconds >= DAY ? `${days}_days` : `${Math.max(1, Math.round(seconds / HOUR))}_hours`;
}

function google(answer: unknown): Told | undefined {
	// What is left is sometimes left out. Nobody says that this means "nothing", so it counts as not told.
	if (!isObject(answer) || !isNumber(answer.remainingPercentage)) return undefined;
	const { remainingPercentage: left, resetTime } = answer;
	return {
		plan: "",
		limits: [
			{
				name: "month",
				used: share(100 - left),
				reached: left <= 0,
				resetsAt: typeof resetTime === "string" ? timeOf(Date.parse(resetTime)) : NO_TIME,
			},
		],
	};
}
