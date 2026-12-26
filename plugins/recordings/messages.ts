import { recordingsPlugin } from "./plugin.ts";

export const messages = recordingsPlugin.messages({
	en: {
		title: "Screen recordings",
		recording: "Recording",
		pictures: (count: number) => (count === 0 ? "no pictures" : count === 1 ? "1 picture" : `${count} pictures`),
		label: (length: string, said: string) => `Recording ${length}${said === "" ? "" : `: ${said}`}`,
		nothingSaid: "Nothing was said.",
		unavailable: "The agent can't read this",
		notRead: "The agent couldn't read this",
		picture: (at: number, all: number) => `Picture ${at} of ${all}`,
		failed: "This picture couldn't be loaded.",
		close: "Close",
		next: "Next picture",
		previous: "Previous picture",
		words: "What was said and drawn",
		drew: (shape: string, on: string | undefined) => {
			const what = EN[shape] ?? "marked";
			return on === undefined ? what : `${what} “${on}”`;
		},
	},
	de: {
		title: "Bildschirmaufnahmen",
		recording: "Aufnahme",
		pictures: (count: number) => (count === 0 ? "keine Bilder" : count === 1 ? "1 Bild" : `${count} Bilder`),
		label: (length: string, said: string) => `Aufnahme ${length}${said === "" ? "" : `: ${said}`}`,
		nothingSaid: "Es wurde nichts gesagt.",
		unavailable: "Der Agent kann das nicht lesen",
		notRead: "Der Agent konnte das nicht lesen",
		picture: (at: number, all: number) => `Bild ${at} von ${all}`,
		failed: "Dieses Bild konnte nicht geladen werden.",
		close: "Schließen",
		next: "Nächstes Bild",
		previous: "Voriges Bild",
		words: "Was gesagt und gezeichnet wurde",
		drew: (shape: string, on: string | undefined) => {
			const what = DE[shape] ?? "markiert";
			return on === undefined ? what : `${what}: „${on}“`;
		},
	},
});

/** Hex's shapes; one it adds later is just a mark. */
const EN: Readonly<Record<string, string>> = {
	circle: "circled",
	underline: "underlined",
	line: "drew a line",
	arrow: "drew an arrow",
	tap: "tapped",
	pin: "pinned",
	flag: "flagged",
};
const DE: Readonly<Record<string, string>> = {
	circle: "eingekreist",
	underline: "unterstrichen",
	line: "Linie gezogen",
	arrow: "Pfeil gezeichnet",
	tap: "angetippt",
	pin: "Nadel gesetzt",
	flag: "Moment gemerkt",
};
