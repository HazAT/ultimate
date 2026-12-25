// Which model logins are a subscription, and how every place that shows a cost says so: one list, one set of words.
import type { ModelProviderInfo } from "@earendil-works/pi-roam/v1/providers";

/**
 * The provider types whose login (`oauth`) is a subscription: those pi-ai marks so (`isSubscription`), which Pi Roam
 * doesn't hand on, and our Claude Code.
 */
const PLANS: readonly string[] = [
	"anthropic",
	"claude-code",
	"github-copilot",
	"google-ai-ultra",
	"kimi-coding",
	"meta",
	"openai",
	"openai-codex",
	"xai",
];

/** Whether what runs on this login is covered by a subscription. */
export const isPlan = ({ method, providerType }: Pick<ModelProviderInfo, "method" | "providerType">) =>
	method === "oauth" && PLANS.includes(providerType);

/** The words beside a cost, for a plugin's own `messages`. */
export const costWords = {
	en: {
		plan: "(sub)",
		planNote: "(sub): runs on a subscription.",
		priceNote: "Amounts are list prices, not a bill.",
	},
	de: {
		plan: "(Abo)",
		planNote: "(Abo): läuft über ein Abonnement.",
		priceNote: "Beträge sind Listenpreise, keine Rechnung.",
	},
};
