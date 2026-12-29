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
		kindLine: "Claude Code's models, sign-in and limits",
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
	de: {
		kindTitle: "Claude Code",
		kindLine: "Die Modelle, Anmeldung und Limits von Claude Code",
		tickInspect: "Zeigen, wo der Befehl claude liegt",
		checking: "Suche den Befehl claude…",
		ready: (plan: string) => (plan === "" ? "Angemeldet" : `Angemeldet · Plan ${named(plan)}`),
		missing: "Kein Befehl claude im PATH der Login-Shell dieser Maschine",
		loggedOut:
			"Nicht angemeldet: claude auth login in einem Terminal auf dieser Maschine ausführen, dann Modelle aktualisieren",
		unknown: "Der Befehl claude hat nicht gesagt, ob er angemeldet ist",
		conflict: (variables: string) =>
			`Dieser Pi wurde mit ${variables} gestartet, wodurch claude sich anders anmeldet oder anders bezahlt wird. Ohne starten`,
		noSignIn:
			"Der Befehl claude verwaltet diese Anmeldung: claude auth login in einem Terminal auf dieser Maschine ausführen",
		noModels: "Der Befehl claude hat seine Modelle nicht aufgelistet. Später noch einmal versuchen.",
		usage: "Nutzung",
		limit: (name: string) => {
			if (name === "five_hour") return "5-Stunden-Limit";
			if (name === "seven_day") return "Wochenlimit";
			if (name === "seven_day_overage_included") return "Wochenlimit, einige Modelle";
			return name.startsWith("seven_day_") ? `Wochenlimit, ${named(name.slice(10))}` : named(name);
		},
		used: (share: number) => `${formatNumber(share, PERCENT)} verbraucht`,
		reached: "Limit erreicht",
		resetsToday: (at: number) => `Neu ab ${formatTime(at)}`,
		resets: (at: number) => `Neu ab ${formatTime(at, DAY)}`,
		hasReset: "Zurückgesetzt, seither nichts gemeldet",
		readNow: "Eben gemeldet.",
		read: (ago: string) => `Gemeldet ${ago}.`,
		noUsage: "Wie viel des Plans verbraucht ist, steht hier nach der ersten Antwort.",
		counts: "Anfragen zählen gegen diesen Plan.",
		countsAndStops:
			"Anfragen zählen gegen diesen Plan. Wird eine stattdessen über bezahlte Nutzungsguthaben abgerechnet, hält die Sitzung an.",
		details: "Details",
		command: "Befehl claude",
		checked: "Anmeldung zuletzt geprüft",
		checkedAt: (at: number) => formatTime(at, MOMENT),
	},
});
