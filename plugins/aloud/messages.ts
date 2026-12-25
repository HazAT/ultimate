import { aloudPlugin } from "./plugin.ts";

export const messages = aloudPlugin.messages({
	en: { read: "Read aloud", stop: "Stop reading", noVoice: "This device has no voice of its own to read with." },
	de: { read: "Vorlesen", stop: "Vorlesen stoppen", noVoice: "Dieses Gerät hat keine eigene Stimme zum Vorlesen." },
});
