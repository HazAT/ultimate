import { soundsPlugin } from "./plugin.ts";

export const messages = soundsPlugin.messages({
	en: {
		sounds: "Sounds",
		on: "Play sounds",
		onHint:
			"A soft tone when something waits on you, when an agent answers in a session you opened, and when a branch lands or fails.",
		volume: "Volume",
		quiet: "Quiet",
		medium: "Medium",
		loud: "Loud",
	},
	de: {
		sounds: "Töne",
		on: "Töne abspielen",
		onHint:
			"Ein leiser Ton, wenn etwas auf dich wartet, wenn ein Agent in einer Sitzung antwortet, die du geöffnet hast, und wenn ein Branch landet oder scheitert.",
		volume: "Lautstärke",
		quiet: "Leise",
		medium: "Mittel",
		loud: "Laut",
	},
});
