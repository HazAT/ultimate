import { unreadPlugin } from "./plugin.ts";

export const messages = unreadPlugin.messages({
	en: {
		new: "New",
		markAll: "Mark everything as read",
		markAllAsk: "Mark everything as read?",
		markAllText: "All answers in every project count as read. Questions stay until you answer or dismiss them.",
		markAllAct: "Mark as read",
		neverAsk: "Don't ask again",
		neverAskLine: "You can turn this back on in Preferences, under Unread.",
		askFirst: "Ask before marking everything as read",
		askFirstLine: "Shift+Esc marks everything as read. Off, it does so at once.",
		cardMark: (reason: string) => `Marked its next answer for people: ${reason}`,
		kindTitle: "Unread",
		note: "Whether @ultimate and the coordinators here may mark an answer as meant for you: a small mark until you have seen it.",
		hidden: "Hidden here: agents mark no answers.",
		toolMark: "Mark an answer for people",
		toolMarkLine: "Off, only questions are counted",
	},
	de: {
		new: "Neu",
		markAll: "Alles als gelesen markieren",
		markAllAsk: "Alles als gelesen markieren?",
		markAllText:
			"Alle Antworten in jedem Projekt gelten dann als gelesen. Fragen bleiben, bis du sie beantwortest oder verwirfst.",
		markAllAct: "Als gelesen markieren",
		neverAsk: "Nicht mehr fragen",
		neverAskLine: "Du kannst das in den Einstellungen unter Ungelesen wieder einschalten.",
		askFirst: "Fragen, bevor alles als gelesen markiert wird",
		askFirstLine: "Umschalt+Esc markiert alles als gelesen. Aus: sofort, ohne Frage.",
		cardMark: (reason: string) => `Nächste Antwort für Menschen markiert: ${reason}`,
		kindTitle: "Ungelesen",
		note: "Ob @ultimate und die Koordinatoren hier eine Antwort für dich markieren dürfen: ein kleines Zeichen, bis du sie gesehen hast.",
		hidden: "Hier ausgeblendet: Agenten markieren keine Antworten.",
		toolMark: "Eine Antwort für Menschen markieren",
		toolMarkLine: "Aus: Nur Fragen werden gezählt",
	},
});
