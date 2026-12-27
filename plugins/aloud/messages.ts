import { aloudPlugin } from "./plugin.ts";

export const messages = aloudPlugin.messages({
	en: {
		read: "Read aloud again",
		stop: "Stop reading",
		failed: (why: string) => `Couldn't read it aloud: ${why}`,
	},
	de: {
		read: "Nochmal vorlesen",
		stop: "Vorlesen stoppen",
		failed: (why: string) => `Vorlesen ging nicht: ${why}`,
	},
});
