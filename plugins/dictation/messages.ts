import { dictationPlugin } from "./plugin.ts";

export const messages = dictationPlugin.messages({
	en: {
		dictate: "Dictate",
		stop: "Stop and write it down",
		drop: "Throw it away",
		writing: "Writing it down",
		title: "Where your voice goes",
		toOpenai:
			"This Pi sends the recording to OpenAI, which turns it into text. It costs $0.0045 a minute on this Pi's OpenAI key, which everyone who may write here can use.",
		toBrowser:
			"Your browser turns speech into text. Depending on the browser, it sends the audio to a speech service on the internet or keeps it on your device. This Pi can't tell which, and gets no audio.",
		unsent: "The text goes into the message box. You send it.",
		start: "Start",
		again: "Try again",
		failed: "Dictation didn't work",
		nothing: "No words were heard.",
		notSecure: "The microphone needs HTTPS or localhost. Open this Pi at its https address.",
		noWay: "This browser can't turn speech into text. It works in every browser once an owner adds an OpenAI model provider with an API key.",
		blocked: "The microphone is blocked. Allow it for this page in the browser's settings.",
		noMicrophone: "No microphone was found.",
		noService:
			"This browser's speech service didn't answer. Chromium has none. It works in every browser once an owner adds an OpenAI model provider with an API key.",
		noRecording: "The recording didn't start.",
		mayNotWrite: "Only people who may write here can dictate.",
		busy: "Another recording of yours is still being written down. Try again in a moment.",
		noKey: "This Pi has no OpenAI API key that this session may use any more.",
		keyRefused: "OpenAI refused this Pi's API key.",
		openaiFailed: (status: number) => `OpenAI couldn't write it down (${status}).`,
		openaiAway: "OpenAI didn't answer.",
	},
	de: {
		dictate: "Diktieren",
		stop: "Stoppen und aufschreiben",
		drop: "Verwerfen",
		writing: "Wird aufgeschrieben",
		title: "Wohin deine Stimme geht",
		toOpenai:
			"Dieser Pi schickt die Aufnahme an OpenAI, das sie in Text umwandelt. Das kostet 0,0045 $ pro Minute über den OpenAI-Schlüssel dieses Pi, den alle benutzen können, die hier schreiben dürfen.",
		toBrowser:
			"Dein Browser wandelt Sprache in Text um. Je nach Browser schickt er die Aufnahme dafür an einen Sprachdienst im Internet oder behält sie auf deinem Gerät. Dieser Pi weiß nicht, was davon zutrifft, und bekommt keine Aufnahme.",
		unsent: "Der Text kommt ins Nachrichtenfeld. Du schickst ihn ab.",
		start: "Start",
		again: "Noch einmal",
		failed: "Das Diktat hat nicht geklappt",
		nothing: "Es waren keine Wörter zu hören.",
		notSecure: "Das Mikrofon braucht HTTPS oder localhost. Öffne diesen Pi über seine https-Adresse.",
		noWay: "Dieser Browser kann Sprache nicht in Text umwandeln. In jedem Browser geht es, sobald ein Eigentümer einen OpenAI-Modellanbieter mit API-Schlüssel hinzufügt.",
		blocked: "Das Mikrofon ist gesperrt. Erlaube es für diese Seite in den Einstellungen des Browsers.",
		noMicrophone: "Es wurde kein Mikrofon gefunden.",
		noService:
			"Der Sprachdienst dieses Browsers hat nicht geantwortet. Chromium hat keinen. In jedem Browser geht es, sobald ein Eigentümer einen OpenAI-Modellanbieter mit API-Schlüssel hinzufügt.",
		noRecording: "Die Aufnahme ist nicht gestartet.",
		mayNotWrite: "Nur wer hier schreiben darf, kann diktieren.",
		busy: "Eine andere Aufnahme von dir wird noch aufgeschrieben. Versuch es gleich noch einmal.",
		noKey: "Dieser Pi hat keinen OpenAI-API-Schlüssel mehr, den diese Sitzung benutzen darf.",
		keyRefused: "OpenAI hat den API-Schlüssel dieses Pi abgelehnt.",
		openaiFailed: (status: number) => `OpenAI konnte es nicht aufschreiben (${status}).`,
		openaiAway: "OpenAI hat nicht geantwortet.",
	},
});
