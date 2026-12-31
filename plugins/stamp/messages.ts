import { stampPlugin } from "./plugin.ts";

export const messages = stampPlugin.messages({
	en: {
		agents: "Agents",
		tell: "Tell agents my time and device",
		tellHint:
			"A line only the agent reads: the time after an hour of quiet or on a new day, and phone, tablet or computer when that changes. Whoever may read the chat can find it.",
	},
	de: {
		agents: "Agenten",
		tell: "Agenten Zeit und Gerät sagen",
		tellHint:
			"Eine Zeile, die nur der Agent liest: die Zeit nach einer Stunde Ruhe oder an einem neuen Tag, und Handy, Tablet oder Computer, wenn das wechselt. Wer den Chat lesen darf, kann sie finden.",
	},
});
