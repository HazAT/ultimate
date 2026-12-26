import { formatNumber, formatTime } from "@earendil-works/pi-roam/v1";
import { duration } from "../shared/duration.ts";
import { costWords } from "../shared/subscriptions.ts";
import { barPlugin } from "./plugin.ts";

/** "Dec 26, 2026, 14:00". */
const day = (at: number) =>
	formatTime(at, {
		...({ year: "numeric", month: "short", day: "numeric" } as const),
		...({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const),
	});
const percent = (share: number) => formatNumber(share, { style: "percent", maximumFractionDigits: 0 });
const DAY = 24 * 60 * 60_000;
/** "Mon 14:00", and "Jan 9, 14:00" once a weekday alone could be the wrong one. */
const moment = (at: number, ms: number) => {
	const day = ms > 6 * DAY ? ({ month: "short", day: "numeric" } as const) : ({ weekday: "short" } as const);
	return formatTime(at, { ...day, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
};
const CLOCK = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
/** "14:20" today, else as `moment`. */
const around = (at: number, now: number) =>
	new Date(at).toDateString() === new Date(now).toDateString() ? formatTime(at, CLOCK) : moment(at, at - now);
/** "2d 4h", in whole minutes. */
const left = (ms: number) => duration(Math.max(1, Math.ceil(ms / 60_000)) * 60_000);
/** A limit in words. One for some models alone names them behind ":" (`Limit`) or, as Claude Code does, behind the week. */
const limitIn =
	(said: { week: string; month: string; hours: string; days: string; some: string }) =>
	(limit: string): string => {
		const [name = "", ...rest] = limit.split(":");
		const of = rest.length === 0 ? "" : `, ${rest.join(":")}`;
		const [, count, unit] = /^(\d+)_(hours|days)$/.exec(name) ?? [];
		if (name === "seven_day") return said.week + of;
		if (name === "month") return said.month + of;
		if (name === "five_hour") return `5 ${said.hours}${of}`;
		if (count !== undefined) return `${count} ${unit === "days" ? said.days : said.hours}${of}`;
		if (name === "seven_day_overage_included") return `${said.week}, ${said.some}`;
		return name.startsWith("seven_day_") ? `${said.week}, ${words(name.slice(10))}` : words(name) + of;
	};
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
		limit: limitIn({ week: "Week", month: "Month", hours: "hours", days: "days", some: "some models" }),
		percent,
		reached: "limit reached",
		hasReset: "reset",
		resetsIn: (at: number, ms: number) => `resets ${moment(at, ms)}, in ${left(ms)}`,
		lasts: "lasts until then at this pace",
		runsOut: (at: number, now: number) => `runs out around ${around(at, now)} at this pace`,
		limitsNote: "As each provider last reported it.",
		notRenewed: "The last check didn't work.",
		closed: "Its limits can't be read: it has settings of its own in Pi Roam, such as a changed model.",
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
		runsName: "What this Pi runs",
		day,
		patched: "patched",
		edited: "edited",
		build: (build: string) => `pi.dev's build ${build}`,
		after: (count: number, tag: string) =>
			count === 0
				? `the release ${tag}`
				: `${formatNumber(count)} ${count === 1 ? "commit" : "commits"} after ${tag}`,
		onTop: (count: number) => (count === 1 ? "1 patch on top:" : `${formatNumber(count)} patches on top:`),
		withPatches: "With Ultimate's patches",
		older: (count: number) => `and ${formatNumber(count)} older`,
		unknown: "unknown",
		unknownRoam: (version: string) =>
			`It calls itself ${version}. Its folder changed since the start, so the commit isn't known.`,
		noGit: "Not from a git repository",
		release: (commit: string) => `Release ${commit}`,
		ranEdited: "Loaded with changes that weren't committed",
		uncommitted: (count: number) =>
			count === 1 ? "1 uncommitted file in its folder" : `${formatNumber(count)} uncommitted files in its folder`,
		waitsRestart: (what: string) => `Waits for a restart: ${what}`,
		waits: (count: number) =>
			count === 1 ? "1 commit isn't loaded yet:" : `${formatNumber(count)} commits aren't loaded yet:`,
		waitsOther: (commit: string) => `Its folder is at ${commit}, which isn't loaded`,
		waitsFiles: "Its folder has changes that aren't loaded",
		fails: (names: string) => `Fails to load: ${names}`,
		copy: "Copy all of it",
		copied: "Copied",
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
		limit: limitIn({ week: "Woche", month: "Monat", hours: "Stunden", days: "Tage", some: "einige Modelle" }),
		percent,
		reached: "Limit erreicht",
		hasReset: "zurückgesetzt",
		resetsIn: (at: number, ms: number) => `neu ab ${moment(at, ms)}, in ${left(ms)}`,
		lasts: "reicht bei dem Tempo bis dahin",
		runsOut: (at: number, now: number) => `bei dem Tempo leer gegen ${around(at, now)}`,
		limitsNote: "So hat es jeder Anbieter zuletzt gemeldet.",
		notRenewed: "Die letzte Abfrage hat nicht geklappt.",
		closed:
			"Die Limits lassen sich nicht lesen: Der Anbieter hat in Pi Roam eigene Einstellungen, etwa ein geändertes Modell.",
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
		runsName: "Was auf diesem Pi läuft",
		day,
		patched: "gepatcht",
		edited: "geändert",
		build: (build: string) => `Build ${build} von pi.dev`,
		after: (count: number, tag: string) =>
			count === 0
				? `das Release ${tag}`
				: `${formatNumber(count)} ${count === 1 ? "Commit" : "Commits"} nach ${tag}`,
		onTop: (count: number) => (count === 1 ? "1 Patch darauf:" : `${formatNumber(count)} Patches darauf:`),
		withPatches: "Mit den Patches von Ultimate",
		older: (count: number) => `und ${formatNumber(count)} ältere`,
		unknown: "unbekannt",
		unknownRoam: (version: string) =>
			`Es nennt sich ${version}. Der Ordner hat sich seit dem Start geändert, der Commit ist nicht bekannt.`,
		noGit: "Nicht aus einem Git-Repository",
		release: (commit: string) => `Release ${commit}`,
		ranEdited: "Mit Änderungen geladen, die nicht committet waren",
		uncommitted: (count: number) =>
			count === 1
				? "1 nicht committete Datei im Ordner"
				: `${formatNumber(count)} nicht committete Dateien im Ordner`,
		waitsRestart: (what: string) => `Wartet auf einen Neustart: ${what}`,
		waits: (count: number) =>
			count === 1 ? "1 Commit ist noch nicht geladen:" : `${formatNumber(count)} Commits sind noch nicht geladen:`,
		waitsOther: (commit: string) => `Der Ordner steht auf ${commit}, was nicht geladen ist`,
		waitsFiles: "Der Ordner hat Änderungen, die nicht geladen sind",
		fails: (names: string) => `Lädt nicht: ${names}`,
		copy: "Alles kopieren",
		copied: "Kopiert",
	},
});
