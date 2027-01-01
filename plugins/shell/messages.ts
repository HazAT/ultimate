import { formatTime } from "@earendil-works/pi-roam/v1";
import type { PluginsStatus } from "@earendil-works/pi-roam/v1/control";
import { shellPlugin } from "./plugin.ts";

const CLOCK: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
/** When something started: the time alone on the same day. */
const when = (at: number) =>
	formatTime(
		at,
		new Date(at).toDateString() === new Date().toDateString() ? CLOCK : { day: "numeric", month: "short", ...CLOCK },
	);

/** Pi Roam gives the reason of a failed run as a short code: `model_error`. */
const spoken = (code: string) => code.replaceAll("_", " ");
const FAILED_BY: Readonly<Record<string, string>> = {
	model_error: "Fehler vom Modell",
	no_model: "kein Modell",
	interrupted: "unterbrochen",
	restart_limit: "zu viele Neustarts",
	turn_limit: "zu viele Schritte",
};

export const messages = shellPlugin.messages({
	en: {
		app: "Ultimate",
		// A place's settings: our things' sections, each with a short note (`own-section.ts`).
		modelsSection: "Models",
		modelsSectionNote: "what agents run on",
		memorySection: "Memory",
		memorySectionNote: "what Ultimate keeps",
		workSection: "Work",
		workSectionNote: "branches, automations, goals",
		toolsSection: "Agent tools",
		toolsSectionNote: "what agents may call",
		rail: "Sessions",
		newSession: "New session",
		newAny: "New session, project or thing",
		line: "Working for @ultimate",
		lander: "Lander",
		queue: (count: number) => `${count} waiting`,
		handed: "Submitted to the lander",
		landerSettings: "Repository settings",
		stepOf: (at: number, of: number) => `Step ${at} of ${of}`,
		step_prepare: "preparing the worktree",
		step_setup: "setup",
		step_merge: "merging",
		step_check: "checking",
		step_move: "moving the target",
		step_push: "pushing",
		landedTitle: "Landed",
		concludedTitle: "Concluded",
		landed: "landed",
		concluded: "concluded",
		kept: "kept",
		newChatWith: (name: string) => `New chat with ${name}`,
		specialistFault: "its file can't be used",
		specialistGone: "no longer in the repository",
		more: (count: number) => `+${count} more`,
		fewer: "fewer",
		notAvailable: "Not available",
		unavailableForOwner:
			"What this address leads to was archived or removed, or the address is from another Pi or was copied wrong.",
		unavailableForOthers:
			"What this address leads to was archived or removed, or it isn't shared with you. An owner of this Pi can share it with you.",
		unavailableLanded: "This branch landed, and its chat is archived: a finished branch stays readable for 2 days.",
		unavailableConcluded:
			"This branch was concluded, and its chat is archived: a finished branch stays readable for 2 days.",
		unavailableHome: "Home",
		unavailableOpen: (name: string) => `Open ${name}`,
		unavailableBack: "Back",
		starting: "starting",
		working: "working",
		testing: "testing",
		waitsFor: "waits for",
		anotherBranch: "another branch",
		waits: "needs you",
		yourYes: "Your yes to land it",
		asked: "asked someone else",
		stuckCount: (count: number) => `${count} stuck`,
		failedCount: (count: number) => `${count} failed`,
		helpers: (count: number) => `${count} ${count === 1 ? "helper" : "helpers"}`,
		helpersOf: (name: string) => `Helpers of ${name}`,
		thinking: "thinking",
		compacting: "compacting",
		done: "done",
		quiet: "quiet",
		idle: "idle",
		submitted: "queued",
		waiting: "asked an owner",
		landing: "landing",
		failed: "failed",
		stuck: "stuck",
		failedBy: spoken,
		started: "started",
		workingFor: (span: string | undefined, at: number) =>
			span === undefined ? `Started ${when(at)}` : `Working for ${span} · started ${when(at)}`,
		memory: "Project memory",
		onGithub: (name: string) => `Open ${name} on GitHub`,
		linksTitle: "Links",
		worksWith: (name: string) => `works with ${name}`,
		linkOpen: (name: string) => `Open the chat of ${name}'s @ultimate`,
		linkPaused: "paused",
		linkEnd: "End",
		linkEndTitle: (name: string) => `End the link with ${name}?`,
		linkEndText: "Both @ultimates stop writing to each other, and both chats say so. An owner can link them again.",
		public: "public",
		private: "private",
		internal: "internal",
		globalMemory: "Ultimate's memory",
		globalAutomations: "Automations",
		unread: "new answer",
		toRead: (count: number) => `${count} unread ${count === 1 ? "message" : "messages"} for you`,
		waitForYou: (count: number) => `${count} ${count === 1 ? "waits" : "wait"} for you`,
		ultimateWorks: "Ultimate working",
		landerWorks: "landing",
		backgroundFailed: "background checks failed",
		coordinatorsWork: (count: number) =>
			count === 0 ? "" : `${count} ${count === 1 ? "coordinator" : "coordinators"} working`,
		specialistsWork: (count: number) =>
			count === 0 ? "" : `${count} ${count === 1 ? "specialist" : "specialists"} working`,
		othersWork: (count: number) =>
			count === 0 ? "" : `${count} ${count === 1 ? "other session" : "other sessions"} working`,
		markRead: (name: string) => `Mark ${name} as read`,
		markReadLine: "Mark as read. Shift+Esc: everything",
		markReadItem: "Mark as read",
		ultimateSettings: "Ultimate's settings",
		projects: "Projects",
		groupItem: "Group…",
		groupLine: "Group",
		groupName: "The group's name",
		groupHint: "Double-click the name to rename it; drag the row to move the group",
		newGroupName: "Group",
		noGroup: "No group",
		newGroup: "New group",
		renameGroup: "Rename its group",
		groupShow: (name: string) => `Show the projects of ${name}`,
		groupHide: (name: string) => `Hide the projects of ${name}`,
		groupActions: (name: string) => `Actions for ${name}`,
		groupRename: "Rename",
		groupRemove: "Remove group",
		someoneWorks: "Somebody works here",
		tabs: "Tabs",
		closeTab: (name: string) => `Close ${name}`,
		unseen: "New",
		add: "Add",
		addView: "Add a view",
		newThing: "New…",
		tabLanded: (title: string) => `“${title}” landed.`,
		tabConcluded: (title: string) => `“${title}” is concluded.`,
		unsent: "You hadn't sent this to it yet:",
		close: "Close",
		offline: "Offline",
		connecting: "Connecting…",
		pluginsAre: (now: Exclude<PluginsStatus, { kind: "none" }>) => {
			switch (now.kind) {
				case "failed":
					return `${now.count} ${now.count === 1 ? "plugin" : "plugins"} failed`;
				case "policy":
					return "Device policy has a problem";
				case "restart":
					return "Restart needed";
				case "changed":
					return `${now.count} ${now.count === 1 ? "plugin" : "plugins"} changed`;
				case "updates":
					return `${now.count} plugin ${now.count === 1 ? "update" : "updates"}`;
			}
		},
		yourSettings: "Your settings",
		back: "Back",
		backEsc: "Back (Esc)",
		onTop: "Current project on top",
		onTopHint:
			"The project you are in moves to the top of the sidebar, the others follow by last activity. Off: they stay in order of their names, and the one you press stays where it is. Works at once.",
		zoom: "Zoom with two fingers",
		zoomHint:
			"Lets you enlarge the page on a touch screen; it can then shift a little under your finger. Works at once.",
	},
	de: {
		app: "Ultimate",
		modelsSection: "Modelle",
		modelsSectionNote: "worauf Agenten laufen",
		memorySection: "Gedächtnis",
		memorySectionNote: "was Ultimate behält",
		workSection: "Arbeit",
		workSectionNote: "Branches, Automationen, Ziele",
		toolsSection: "Agenten-Werkzeuge",
		toolsSectionNote: "was Agenten aufrufen dürfen",
		rail: "Sitzungen",
		newSession: "Neue Sitzung",
		newAny: "Neue Sitzung, neues Projekt oder Ding",
		line: "Arbeiten für @ultimate",
		lander: "Lander",
		queue: (count: number) => `${count} ${count === 1 ? "wartet" : "warten"}`,
		handed: "Beim Lander eingereicht",
		landerSettings: "Einstellungen des Repositorys",
		stepOf: (at: number, of: number) => `Schritt ${at} von ${of}`,
		step_prepare: "bereitet den Worktree vor",
		step_setup: "Einrichtung",
		step_merge: "merget",
		step_check: "prüft",
		step_move: "bewegt das Ziel",
		step_push: "pusht",
		landedTitle: "Gelandet",
		concludedTitle: "Abgeschlossen",
		landed: "gelandet",
		concluded: "abgeschlossen",
		kept: "behalten",
		newChatWith: (name: string) => `Neuer Chat mit ${name}`,
		specialistFault: "Datei nicht zu gebrauchen",
		specialistGone: "nicht mehr im Repository",
		more: (count: number) => `+${count} weitere`,
		fewer: "weniger",
		notAvailable: "Nicht verfügbar",
		unavailableForOwner:
			"Was diese Adresse öffnet, wurde archiviert oder entfernt, oder die Adresse stammt von einem anderen Pi oder ist falsch kopiert.",
		unavailableForOthers:
			"Was diese Adresse öffnet, wurde archiviert oder entfernt, oder es ist nicht mit dir geteilt. Ein Owner dieses Pi kann es mit dir teilen.",
		unavailableLanded:
			"Dieser Branch ist gelandet, und sein Chat ist archiviert: Ein beendeter Branch bleibt 2 Tage lang lesbar.",
		unavailableConcluded:
			"Dieser Branch wurde abgeschlossen, und sein Chat ist archiviert: Ein beendeter Branch bleibt 2 Tage lang lesbar.",
		unavailableHome: "Startseite",
		unavailableOpen: (name: string) => `${name} öffnen`,
		unavailableBack: "Zurück",
		starting: "startet",
		working: "arbeitet",
		testing: "testet",
		waitsFor: "wartet auf",
		anotherBranch: "einen anderen Branch",
		waits: "braucht dich",
		yourYes: "Dein Ja zum Landen",
		asked: "fragt jemand anderen",
		stuckCount: (count: number) => `${count} ${count === 1 ? "steckt" : "stecken"} fest`,
		failedCount: (count: number) => `${count} gescheitert`,
		helpers: (count: number) => `${count} Helfer`,
		helpersOf: (name: string) => `Helfer von ${name}`,
		thinking: "denkt nach",
		compacting: "fasst zusammen",
		done: "fertig",
		quiet: "still",
		idle: "bereit",
		submitted: "eingereiht",
		waiting: "fragt einen Eigentümer",
		landing: "landet",
		failed: "gescheitert",
		stuck: "steckt fest",
		failedBy: (code: string) => FAILED_BY[code] ?? spoken(code),
		started: "begonnen",
		workingFor: (span: string | undefined, at: number) =>
			span === undefined ? `Begonnen ${when(at)}` : `Arbeitet seit ${span} · begonnen ${when(at)}`,
		memory: "Projektgedächtnis",
		onGithub: (name: string) => `${name} auf GitHub öffnen`,
		linksTitle: "Verknüpfungen",
		worksWith: (name: string) => `arbeitet mit ${name}`,
		linkOpen: (name: string) => `Den Chat des @ultimate von ${name} öffnen`,
		linkPaused: "pausiert",
		linkEnd: "Beenden",
		linkEndTitle: (name: string) => `Verknüpfung mit ${name} beenden?`,
		linkEndText:
			"Beide @ultimates schreiben einander nicht mehr, und beide Chats sagen es. Ein Owner kann sie wieder verknüpfen.",
		public: "öffentlich",
		private: "privat",
		internal: "intern",
		globalMemory: "Gedächtnis von Ultimate",
		globalAutomations: "Automationen",
		unread: "neue Antwort",
		toRead: (count: number) => `${count} ungelesene ${count === 1 ? "Nachricht" : "Nachrichten"} für dich`,
		waitForYou: (count: number) => `${count} ${count === 1 ? "wartet" : "warten"} auf dich`,
		ultimateWorks: "Ultimate arbeitet",
		landerWorks: "landet",
		backgroundFailed: "Hintergrundprüfungen gescheitert",
		coordinatorsWork: (count: number) =>
			count === 0 ? "" : `${count} ${count === 1 ? "Koordinator arbeitet" : "Koordinatoren arbeiten"}`,
		specialistsWork: (count: number) =>
			count === 0 ? "" : `${count} ${count === 1 ? "Spezialist arbeitet" : "Spezialisten arbeiten"}`,
		othersWork: (count: number) =>
			count === 0 ? "" : `${count} ${count === 1 ? "andere Sitzung arbeitet" : "andere Sitzungen arbeiten"}`,
		markRead: (name: string) => `${name} als gelesen markieren`,
		markReadLine: "Als gelesen markieren. Umschalt+Esc: alles",
		markReadItem: "Als gelesen markieren",
		ultimateSettings: "Einstellungen von Ultimate",
		projects: "Projekte",
		groupItem: "Gruppe…",
		groupLine: "Gruppe",
		groupName: "Name der Gruppe",
		groupHint: "Doppelklick auf den Namen benennt sie um; die Zeile ziehen verschiebt die Gruppe",
		newGroupName: "Gruppe",
		noGroup: "Keine Gruppe",
		newGroup: "Neue Gruppe",
		renameGroup: "Ihre Gruppe umbenennen",
		groupShow: (name: string) => `Die Projekte von ${name} zeigen`,
		groupHide: (name: string) => `Die Projekte von ${name} ausblenden`,
		groupActions: (name: string) => `Aktionen für ${name}`,
		groupRename: "Umbenennen",
		groupRemove: "Gruppe auflösen",
		someoneWorks: "Hier arbeitet jemand",
		tabs: "Tabs",
		closeTab: (name: string) => `${name} schließen`,
		unseen: "Neu",
		add: "Hinzufügen",
		addView: "Ansicht hinzufügen",
		newThing: "Neu…",
		tabLanded: (title: string) => `„${title}“ ist gelandet.`,
		tabConcluded: (title: string) => `„${title}“ ist abgeschlossen.`,
		unsent: "Das hattest du ihm noch nicht geschickt:",
		close: "Schließen",
		offline: "Offline",
		connecting: "Verbindet…",
		pluginsAre: (now: Exclude<PluginsStatus, { kind: "none" }>) => {
			switch (now.kind) {
				case "failed":
					return `${now.count} ${now.count === 1 ? "Plugin" : "Plugins"} gescheitert`;
				case "policy":
					return "Problem mit der Geräterichtlinie";
				case "restart":
					return "Neustart nötig";
				case "changed":
					return `${now.count} ${now.count === 1 ? "Plugin" : "Plugins"} geändert`;
				case "updates":
					return `${now.count} ${now.count === 1 ? "Plugin-Update" : "Plugin-Updates"}`;
			}
		},
		yourSettings: "Deine Einstellungen",
		back: "Zurück",
		backEsc: "Zurück (Esc)",
		onTop: "Aktuelles Projekt oben",
		onTopHint:
			"Das Projekt, in dem du bist, rückt in der Seitenleiste nach oben, die anderen folgen nach letzter Aktivität. Aus: Sie bleiben nach Namen geordnet, und das, auf das du drückst, bleibt an seinem Platz. Wirkt sofort.",
		zoom: "Mit zwei Fingern zoomen",
		zoomHint:
			"Damit kannst du die Seite auf einem Touchscreen vergrößern; sie kann sich dann unter dem Finger etwas verschieben. Wirkt sofort.",
	},
});
