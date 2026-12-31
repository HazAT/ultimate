import { loaderPlugin } from "./plugin.ts";

const EN = {
	quoted: (title: string) => `“${title}”`,
	in: (project: string) => ` in the project ${project}`,
	one: "A session",
	many: "sessions",
	and: "and",
	other: ["other session", "other sessions"],
};
const DE = {
	quoted: (title: string) => `„${title}“`,
	in: (project: string) => ` im Projekt ${project}`,
	one: "Eine Sitzung",
	many: "Sitzungen",
	and: "und",
	other: ["weitere Sitzung", "weitere Sitzungen"],
};

/** A session by its title, and its project where that is another than the reader's. */
export type Named = { readonly title: string; readonly project?: string };

/** The sessions of these titles and `others` that aren't named, as a sentence begins. */
function sessions(titles: readonly Named[], others: number, words: typeof EN): string {
	if (titles.length === 0) return others === 1 ? words.one : `${others} ${words.many}`;
	const all = [
		...titles.map(({ title, project }) => words.quoted(title) + (project === undefined ? "" : words.in(project))),
		...(others === 0 ? [] : [`${others} ${words.other[others === 1 ? 0 : 1]}`]),
	];
	return all.length === 1 ? all[0]! : `${all.slice(0, -1).join(", ")} ${words.and} ${all.at(-1)}`;
}

export const messages = loaderPlugin.messages({
	en: {
		failed: (commit: string) => `What landed as ${commit} fails in this Pi`,
		cut: (commit: string) => `Connection lost while ${commit} was loaded, nothing to repair`,
		lost: (titles: readonly Named[], others: number) => {
			const who = sessions(titles, others, EN);
			const did =
				titles.length + others === 1
					? "lost its connection during the load and restarts by itself"
					: "lost their connection during the load and restart by themselves";
			return `${who} ${did}. A tool call under way there may have been cut off. That needs no repair.`;
		},
		waiting: (commit: string) => `What landed as ${commit} isn't loaded yet`,
		restart: (commit: string) => `What landed as ${commit} needs a restart of this Pi`,
		loaded: (commit: string) => `What landed as ${commit} is loaded and runs`,
		broken: "This part of Ultimate failed. The rest of the page works.",
	},
	de: {
		failed: (commit: string) => `Was als ${commit} gelandet ist, scheitert in diesem Pi`,
		cut: (commit: string) => `Verbindung verloren, während ${commit} geladen wurde: nichts zu reparieren`,
		lost: (titles: readonly Named[], others: number) => {
			const who = sessions(titles, others, DE);
			const did =
				titles.length + others === 1
					? "hat beim Laden die Verbindung verloren und startet von selbst neu"
					: "haben beim Laden die Verbindung verloren und starten von selbst neu";
			return `${who} ${did}. Ein laufender Werkzeugaufruf dort kann abgebrochen sein. Zu reparieren ist daran nichts.`;
		},
		waiting: (commit: string) => `Was als ${commit} gelandet ist, ist noch nicht geladen`,
		restart: (commit: string) => `Was als ${commit} gelandet ist, braucht einen Neustart dieses Pi`,
		loaded: (commit: string) => `Was als ${commit} gelandet ist, ist geladen und läuft`,
		broken: "Dieser Teil von Ultimate ist ausgefallen. Der Rest der Seite geht.",
	},
});
