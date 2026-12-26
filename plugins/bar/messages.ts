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
/** "Dec 26". */
const date = (at: number) => formatTime(at, { month: "short", day: "numeric" });
/** "14:05" today, else "Dec 25, 14:05". */
const when = (at: number) =>
	new Date(at).toDateString() === new Date().toDateString()
		? formatTime(at, CLOCK)
		: formatTime(at, { month: "short", day: "numeric", ...CLOCK });
const isToday = (at: number) => new Date(at).toDateString() === new Date().toDateString();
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
		copy: "Copy details",
		copied: "Copied",
		date,
		clock: (at: number) => formatTime(at, CLOCK),
		updating: "updating",
		newer: "something newer",
		runsRow: "Runs",
		newestRow: "Newest",
		main: "main",
		buildOf: (build: string) => `build ${build}`,
		patchesOn: (count: number) => (count === 1 ? "1 patch on top" : `${formatNumber(count)} patches on top`),
		asOf: (commit: string) => `as of ${commit}`,
		commitsNewer: (count: number) =>
			count < 0 ? "newer" : count === 1 ? "1 commit newer" : `${formatNumber(count)} commits newer`,
		andMore: (count: number) => `and ${formatNumber(count)} more`,
		waitsForUltimate: "No release of Ultimate fits this build yet: it is offered once one does.",
		nothingHere: "Nothing to update here: each landing is loaded.",
		tickRoam: "Update Pi Roam",
		tickUltimate: "Update Ultimate",
		notChecked: "Not checked yet",
		checking: "Checking…",
		checked: (ago: string) => `Checked ${ago}`,
		checkFailed: "the last check didn't work",
		checkNow: "Check now",
		handOver: "Update with Ultimate…",
		handOverNote: "Opens its chat with the request in the box; you send it.",
		noGlobal: "Ultimate above all projects has no chat on this Pi yet.",
		updatingSince: (at: number) => `Updating since ${formatTime(at, CLOCK)}`,
		updatingWho:
			"Ultimate above all projects is at it. The page goes offline for about a minute while the Pi restarts.",
		updated: (at: number) => `Updated ${isToday(at) ? "today at" : "on"} ${when(at)}`,
		wentBack: (at: number) => `Went back ${isToday(at) ? "today at" : "on"} ${when(at)}`,
		failed: (at: number) => `The update failed ${isToday(at) ? "today at" : "on"} ${when(at)}`,
		cutOff: (step: string) => `The update was cut off at "${step}": run again, it carries on.`,
		wayBack: "Way back:",
		openChat: "Open its chat",
		/** What the person sends Ultimate above all projects, in their own name. */
		askUpdate: (roam: string, ultimate: string) =>
			`Update ${[roam === "" ? "" : `Pi Roam to build ${roam}`, ultimate === "" ? "" : `Ultimate to ${ultimate}`]
				.filter((each) => each !== "")
				.join(" and ")}.`,
		askSwitch: (commit: string) => `Update Pi Roam on this Pi to main ${commit}.`,
		reloadName: "Reload of what landed",
		reloadComing: "reload soon",
		reloading: "reloading",
		reloaded: (at: number) => `reloaded ${formatTime(at, CLOCK)}`,
		reloadFailed: (at: number) => `reload failed ${formatTime(at, CLOCK)}`,
		reloadFailedShort: "reload failed",
		reloadComingSince: (at: number) => `Landed at ${when(at)}, about to load`,
		reloadingSince: (at: number) => `Loading since ${formatTime(at, { ...CLOCK, second: "2-digit" })}`,
		reloadedAt: (at: number, ms: number) =>
			`Loaded ${isToday(at) ? "today at" : "on"} ${when(at)}, in ${duration(Math.max(1_000, ms))}`,
		reloadFailedAt: (at: number) => `Loaded ${isToday(at) ? "today at" : "on"} ${when(at)}, and something fails`,
		reloadWaits: (why: string) => `Waits for ${why}.`,
		reloadWhat: "Plugins of this Pi load what landed by themselves. Agents go on, and open pages take the new code.",
		reloadRepair:
			"Where new code fails to load, the old one runs on. The project's Ultimate was told and has it repaired.",
		brings: "Brings",
		brought: "Brought",
		reloadPlugins: (names: string) => `Plugins: ${names}`,
		showAll: (count: number) => `Show all ${formatNumber(count)} lines`,
		showLess: "Show less",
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
		copy: "Details kopieren",
		copied: "Kopiert",
		date,
		clock: (at: number) => formatTime(at, CLOCK),
		updating: "aktualisiert",
		newer: "etwas Neueres",
		runsRow: "Läuft",
		newestRow: "Neuestes",
		main: "main",
		buildOf: (build: string) => `Build ${build}`,
		patchesOn: (count: number) => (count === 1 ? "1 Patch darauf" : `${formatNumber(count)} Patches darauf`),
		asOf: (commit: string) => `Stand ${commit}`,
		commitsNewer: (count: number) =>
			count < 0 ? "neuer" : count === 1 ? "1 Commit neuer" : `${formatNumber(count)} Commits neuer`,
		andMore: (count: number) => `und ${formatNumber(count)} weitere`,
		waitsForUltimate: "Zu diesem Build passt noch kein Release von Ultimate: Es wird angeboten, sobald eines passt.",
		nothingHere: "Hier gibt es nichts zu aktualisieren: Jede Landung wird geladen.",
		tickRoam: "Pi Roam aktualisieren",
		tickUltimate: "Ultimate aktualisieren",
		notChecked: "Noch nicht geprüft",
		checking: "Prüft…",
		checked: (ago: string) => `Geprüft ${ago}`,
		checkFailed: "die letzte Prüfung hat nicht geklappt",
		checkNow: "Jetzt prüfen",
		handOver: "Mit Ultimate aktualisieren…",
		handOverNote: "Öffnet seinen Chat mit der Bitte im Eingabefeld; du schickst sie ab.",
		noGlobal: "Ultimate über allen Projekten hat auf diesem Pi noch keinen Chat.",
		updatingSince: (at: number) => `Aktualisiert seit ${formatTime(at, CLOCK)}`,
		updatingWho:
			"Ultimate über allen Projekten ist dabei. Die Seite ist etwa eine Minute offline, während der Pi neu startet.",
		updated: (at: number) => `Aktualisiert ${isToday(at) ? "heute um" : "am"} ${when(at)}`,
		wentBack: (at: number) => `Zurückgesetzt ${isToday(at) ? "heute um" : "am"} ${when(at)}`,
		failed: (at: number) => `Die Aktualisierung ist ${isToday(at) ? "heute um" : "am"} ${when(at)} gescheitert`,
		cutOff: (step: string) => `Die Aktualisierung brach bei „${step}“ ab: nochmals gestartet, macht sie weiter.`,
		wayBack: "Weg zurück:",
		openChat: "Seinen Chat öffnen",
		askUpdate: (roam: string, ultimate: string) =>
			`Aktualisiere ${[
				roam === "" ? "" : `Pi Roam auf Build ${roam}`,
				ultimate === "" ? "" : `Ultimate auf ${ultimate}`,
			]
				.filter((each) => each !== "")
				.join(" und ")}.`,
		askSwitch: (commit: string) => `Aktualisiere Pi Roam auf diesem Pi auf main ${commit}.`,
		reloadName: "Neu laden, was gelandet ist",
		reloadComing: "lädt gleich",
		reloading: "lädt neu",
		reloaded: (at: number) => `neu geladen ${formatTime(at, CLOCK)}`,
		reloadFailed: (at: number) => `Laden gescheitert ${formatTime(at, CLOCK)}`,
		reloadFailedShort: "Laden gescheitert",
		reloadComingSince: (at: number) => `Gelandet um ${when(at)}, wird gleich geladen`,
		reloadingSince: (at: number) => `Lädt seit ${formatTime(at, { ...CLOCK, second: "2-digit" })}`,
		reloadedAt: (at: number, ms: number) =>
			`Geladen ${isToday(at) ? "heute um" : "am"} ${when(at)}, in ${duration(Math.max(1_000, ms))}`,
		reloadFailedAt: (at: number) => `Geladen ${isToday(at) ? "heute um" : "am"} ${when(at)}, und etwas scheitert`,
		reloadWaits: (why: string) => `Wartet auf: ${why}.`,
		reloadWhat:
			"Plugins dieses Pi laden von selbst, was gelandet ist. Agenten machen weiter, offene Seiten nehmen den neuen Code.",
		reloadRepair:
			"Wo neuer Code nicht lädt, läuft der alte weiter. Ultimate des Projekts weiß es und lässt es reparieren.",
		brings: "Bringt",
		brought: "Brachte",
		reloadPlugins: (names: string) => `Plugins: ${names}`,
		showAll: (count: number) => `Alle ${formatNumber(count)} Zeilen zeigen`,
		showLess: "Weniger zeigen",
	},
});
