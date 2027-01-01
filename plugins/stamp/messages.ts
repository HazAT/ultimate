import { stampPlugin } from "./plugin.ts";

export const messages = stampPlugin.messages({
	en: {
		agents: "Agents",
		tell: "Tell agents my time and device",
		tellHint:
			"A line the agent reads with your message: the time after an hour of quiet or on a new day, and, when it changes, your device: phone, tablet or computer, its name on the network (as Tailscale or DNS name it, such as your computer's host name) and your browser. Whoever may read the chat sees it under your message.",
		after: (idle: string) => `after ${idle}`,
		phone: "phone",
		tablet: "tablet",
		computer: "computer",
		told: (facts: string) => `Told the agent with this message: ${facts}`,
	},
	de: {
		agents: "Agenten",
		tell: "Agenten Zeit und Gerät sagen",
		tellHint:
			"Eine Zeile, die der Agent mit deiner Nachricht liest: die Zeit nach einer Stunde Ruhe oder an einem neuen Tag, und wenn es wechselt, dein Gerät: Handy, Tablet oder Computer, sein Name im Netz (wie Tailscale oder DNS es nennen, etwa der Hostname deines Computers) und dein Browser. Wer den Chat lesen darf, sieht sie unter deiner Nachricht.",
		after: (idle: string) => `nach ${idle}`,
		phone: "Handy",
		tablet: "Tablet",
		computer: "Computer",
		told: (facts: string) => `Mit dieser Nachricht dem Agenten gesagt: ${facts}`,
	},
});
