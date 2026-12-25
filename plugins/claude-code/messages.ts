import { formatNumber, formatTime } from "@earendil-works/pi-roam/v1";
import { claudePlugin } from "./plugin.ts";

const MOMENT: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };
const DAY: Intl.DateTimeFormatOptions = {
	weekday: "short",
	month: "short",
	day: "numeric",
	hour: "numeric",
	minute: "2-digit",
};
const PERCENT: Intl.NumberFormatOptions = { style: "percent", maximumFractionDigits: 0 };

/** The command's own word for something, as a name: `max` is "Max", `some_team` "Some team". */
const named = (word: string) => word.slice(0, 1).toUpperCase() + word.slice(1).replaceAll("_", " ");

export const messages = claudePlugin.messages({
	en: {
		kindTitle: "Claude Code",
		tickInspect: "See where the claude command is",
		checking: "Looking for the claude command…",
		ready: (plan: string) => (plan === "" ? "Logged in" : `Logged in · ${named(plan)} plan`),
		missing: "No claude command on the PATH of this machine's login shell",
		loggedOut: "Not logged in: run claude auth login in a terminal on this machine, then Refresh models",
		unknown: "The claude command didn't say whether it is logged in",
		conflict: (variables: string) =>
			`This Pi was started with ${variables}, which makes claude log in or be paid another way. Start it without`,
		noSignIn: "The claude command keeps this login: run claude auth login in a terminal on this machine",
		noModels: "The claude command didn't list its models. Try again later.",
		usage: "Usage",
		limit: (name: string) => {
			if (name === "five_hour") return "5-hour limit";
			if (name === "seven_day") return "Weekly limit";
			if (name === "seven_day_overage_included") return "Weekly limit, some models";
			return name.startsWith("seven_day_") ? `Weekly limit, ${named(name.slice(10))}` : named(name);
		},
		used: (share: number) => `${formatNumber(share, PERCENT)} used`,
		reached: "Limit reached",
		resetsToday: (at: number) => `Resets at ${formatTime(at)}`,
		resets: (at: number) => `Resets ${formatTime(at, DAY)}`,
		hasReset: "Has reset, nothing reported since",
		readNow: "Reported just now.",
		read: (ago: string) => `Reported ${ago}.`,
		noUsage: "How much of the plan is used shows here after the first answer.",
		counts: "Requests count against this plan.",
		countsAndStops:
			"Requests count against this plan. If one is charged to paid usage credits instead, the session stops.",
		details: "Details",
		command: "claude command",
		checked: "Login last checked",
		checkedAt: (at: number) => formatTime(at, MOMENT),
	},
});
