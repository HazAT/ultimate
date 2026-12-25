import { formatNumber, formatTime } from "@earendil-works/pi-roam/v1";
import { duration } from "../shared/duration.ts";
import { costWords } from "../shared/subscriptions.ts";
import { barPlugin } from "./plugin.ts";

const percent = (share: number) => formatNumber(share, { style: "percent", maximumFractionDigits: 0 });
/** "Mon 14:00": no limit is longer than a week. */
const moment = (at: number) =>
	formatTime(at, { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** "2d 4h", in whole minutes. */
const left = (ms: number) => duration(Math.max(1, Math.ceil(ms / 60_000)) * 60_000);
/** What no list here names, by the command's own word: "opus" is "Opus", "some_team" "Some team". */
const words = (name: string) => name.slice(0, 1).toUpperCase() + name.slice(1).replaceAll("_", " ");

export const messages = barPlugin.messages({
	en: {
		bar: "Status bar",
		more: "More status",
		agents: (count: number) => (count === 1 ? "1 agent" : `${count} agents`),
		agentsName: "Agents at work and tokens per second",
		atWork: (count: number) => `${count} at work, subagents and threads included`,
		rate: (rate: string) => `↓ ${rate} tokens per second written, on average over the last 10 seconds`,
		rateNote: "An answer under way counts by its text, at 3.5 characters per token, until the provider reports.",
		limitsName: "Subscription limits",
		limit: (name: string) => {
			if (name === "seven_day") return "Week";
			if (name === "five_hour") return "5 hours";
			if (name === "seven_day_overage_included") return "Week, some models";
			return name.startsWith("seven_day_") ? `Week, ${words(name.slice(10))}` : words(name);
		},
		percent,
		reached: "limit reached",
		hasReset: "reset",
		resetsIn: (at: number, ms: number) => `resets ${moment(at)}, in ${left(ms)}`,
		limitsNote: "As Claude Code reported it with its last answer.",
		usedName: "Tokens and cost",
		sent: "sent",
		written: "written",
		price: "list price",
		tools: "Tools",
		total: "Total",
		nothing: "Nothing was used yet.",
		...costWords.en,
		here: "This project",
		everywhere: "All projects",
		sessions: (where: string, count: number) =>
			`${where}: ${count === 1 ? "1 session" : `${count} sessions`} you may open, archived ones included.`,
		deleted: (count: number) =>
			count === 1 ? "Also one that was deleted since." : `Also ${count} that were deleted since.`,
		unread: (count: number) =>
			count === 1
				? "What one of them used before this bar came could not be read. It is added once it runs again."
				: `What ${count} of them used before this bar came could not be read. It is added once they run again.`,
	},
	de: {
		bar: "Statusleiste",
		more: "Mehr Status",
		agents: (count: number) => (count === 1 ? "1 Agent" : `${count} Agenten`),
		agentsName: "Arbeitende Agenten und Tokens pro Sekunde",
		atWork: (count: number) => `${count} bei der Arbeit, Subagenten und Threads eingeschlossen`,
		rate: (rate: string) => `↓ ${rate} geschriebene Tokens pro Sekunde, im Schnitt der letzten 10 Sekunden`,
		rateNote:
			"Eine laufende Antwort zählt nach ihrem Text, mit 3,5 Zeichen je Token, bis der Anbieter die Zahl meldet.",
		limitsName: "Limits der Abonnements",
		limit: (name: string) => {
			if (name === "seven_day") return "Woche";
			if (name === "five_hour") return "5 Stunden";
			if (name === "seven_day_overage_included") return "Woche, einige Modelle";
			return name.startsWith("seven_day_") ? `Woche, ${words(name.slice(10))}` : words(name);
		},
		percent,
		reached: "Limit erreicht",
		hasReset: "zurückgesetzt",
		resetsIn: (at: number, ms: number) => `neu ab ${moment(at)}, in ${left(ms)}`,
		limitsNote: "So wie Claude Code es mit seiner letzten Antwort gemeldet hat.",
		usedName: "Tokens und Kosten",
		sent: "gesendet",
		written: "geschrieben",
		price: "Listenpreis",
		tools: "Werkzeuge",
		total: "Gesamt",
		nothing: "Noch nichts verbraucht.",
		...costWords.de,
		here: "Dieses Projekt",
		everywhere: "Alle Projekte",
		sessions: (where: string, count: number) =>
			`${where}: ${count === 1 ? "1 Sitzung" : `${count} Sitzungen`}, die du öffnen darfst, archivierte eingeschlossen.`,
		deleted: (count: number) => (count === 1 ? "Dazu eine seither gelöschte." : `Dazu ${count} seither gelöschte.`),
		unread: (count: number) =>
			count === 1
				? "Was eine davon vor dieser Leiste verbraucht hat, ließ sich nicht lesen. Es kommt dazu, sobald sie wieder läuft."
				: `Was ${count} davon vor dieser Leiste verbraucht haben, ließ sich nicht lesen. Es kommt dazu, sobald sie wieder laufen.`,
	},
});
