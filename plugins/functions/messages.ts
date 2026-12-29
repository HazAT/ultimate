import { functionsPlugin } from "./plugin.ts";

export const messages = functionsPlugin.messages({
	en: {
		title: "Functions",
		line: "Small prompts a cheap model answers: session names, plain lines",
		tickRead: "See the functions",
		tickUse: "Use the functions",
		tickEdit: "Choose their model and switch them",
		note: "Small fixed prompts that a cheap, fast model answers. Without a model nothing is sent and nothing changes.",
		ownNote: "This project's own settings. They replace all of the whole Pi's until you delete them.",
		hidden: "Disabled here: no plain lines, no names, and agents can't call functions here and below.",
		broken: "This part of Ultimate failed. The rest of the page works.",
		model: "Model",
		company:
			"Ultimate starts with a small one: through Radius if it is connected, else through OpenAI Codex, though your chats may go elsewhere; else one of the same provider and company as the model of new sessions, or none. The model's provider gets what each function below sends, and you pay for every call: a small model without thinking is enough. A Private session only sends to the provider its chat already uses.",
		sends: "What it sends",
		explain: "A plain line for commands and scripts",
		explainSends:
			"Sends each longer command or script to the model's provider as it starts, up to 4,000 characters. Its output is never sent. Passwords, keys and what it writes into files are left out as far as they can be told; a short text can slip through.",
		name: "A short name for new sessions",
		nameSends:
			"Sends the first message of a session a person starts to the model's provider, up to 4,000 characters. Passwords and keys are blanked as far as they can be told, nothing else is left out.",
		judge: "Whether an automation's news matters",
		judgeSends:
			"Sends the news an automation's script found, and what matters to you, to the model's provider, up to 4,000 characters each; only for automations set up that way. Passwords and keys are blanked as far as they can be told. Switched off, nothing is sent, and all their news counts.",
		own: "This project's own",
		ownLine:
			"Files in .pi/functions of the repository, as they landed. Agents call them, and they send what the agent gives them.",
		ownNone:
			"None yet. Ask @ultimate for one and say what it is for. It becomes a file in .pi/functions of the repository and lands like any change.",
		ownNoRepository: "They are files in the project's repository, and this project has none yet.",
		ownFailed: "The repository can't be read just now. The functions above work without what it adds.",
		adds: (name: string) => `A file adds to “${name}”.`,
		more: (count: number) => `${count} more files are left out: 20 count, by name.`,
		classifier: "Model that chooses",
		classifierLine: "For functions that pick one of fixed answers, with how sure the model is.",
		none: "No model",
		gone: (model: string) => `${model} · not available`,
		paused: (time: string, why: string) => `Paused until ${time}, after three failures in a row: ${why}`,
	},
	de: {
		title: "Funktionen",
		line: "Kleine Prompts, die ein günstiges Modell beantwortet: Sitzungsnamen, klare Zeilen",
		tickRead: "Die Funktionen sehen",
		tickUse: "Die Funktionen benutzen",
		tickEdit: "Ihr Modell wählen und sie schalten",
		note: "Kleine feste Prompts, die ein günstiges, schnelles Modell beantwortet. Ohne Modell wird nichts gesendet, und nichts ändert sich.",
		ownNote: "Eigene Einstellungen dieses Projekts. Sie ersetzen alle des ganzen Pi, bis du sie löschst.",
		hidden:
			"Hier abgeschaltet: keine Sätze für Befehle, keine Namen, und Agenten rufen hier und darunter keine Funktionen auf.",
		broken: "Dieser Teil von Ultimate ist ausgefallen. Der Rest der Seite funktioniert.",
		model: "Modell",
		company:
			"Ultimate beginnt mit einem kleinen: über Radius, wenn es verbunden ist, sonst über OpenAI Codex, auch wenn deine Chats woandershin gehen; sonst vom selben Anbieter und Hersteller wie das Modell neuer Sitzungen, oder mit keinem. Der Anbieter des Modells bekommt, was jede Funktion unten sendet, und jeder Aufruf kostet: Ein kleines Modell ohne Nachdenken genügt. Eine private Sitzung sendet nur an den Anbieter, den ihr Chat ohnehin benutzt.",
		sends: "Was sie senden",
		explain: "Ein Satz für Befehle und Skripte",
		explainSends:
			"Sendet jeden längeren Befehl und jedes Skript beim Start an den Anbieter des Modells, bis zu 4.000 Zeichen. Die Ausgabe wird nie gesendet. Passwörter, Schlüssel und was in Dateien geschrieben wird bleiben weg, soweit sie zu erkennen sind; ein kurzer Text kann durchrutschen.",
		name: "Ein kurzer Name für neue Sitzungen",
		nameSends:
			"Sendet die erste Nachricht einer Sitzung, die ein Mensch beginnt, an den Anbieter des Modells, bis zu 4.000 Zeichen. Passwörter und Schlüssel werden geschwärzt, soweit sie zu erkennen sind, sonst bleibt nichts weg.",
		judge: "Ob Neues einer Automation wichtig ist",
		judgeSends:
			"Sendet, was das Skript einer Automation gefunden hat, und was euch wichtig ist, an den Anbieter des Modells, je bis zu 4.000 Zeichen; nur bei Automationen, die so eingerichtet sind. Passwörter und Schlüssel werden geschwärzt, soweit sie zu erkennen sind. Abgeschaltet wird nichts gesendet, und alles Neue zählt.",
		own: "Nur in diesem Projekt",
		ownLine:
			"Dateien in .pi/functions des Repositorys, wie sie gelandet sind. Agenten rufen sie auf, und sie senden, was der Agent ihnen gibt.",
		ownNone:
			"Noch keine. Bitte @ultimate um eine und sag, wofür sie ist. Sie wird eine Datei in .pi/functions des Repositorys und landet wie jede Änderung.",
		ownNoRepository: "Sie sind Dateien im Repository des Projekts, und dieses Projekt hat noch keines.",
		ownFailed: "Das Repository lässt sich gerade nicht lesen. Die Funktionen oben arbeiten ohne das, was es ergänzt.",
		adds: (name) => `Eine Datei ergänzt „${name}“.`,
		more: (count) => `${count} weitere Dateien bleiben weg: 20 zählen, nach Namen.`,
		classifier: "Modell, das auswählt",
		classifierLine: "Für Funktionen, die eine von festen Antworten wählen und sagen, wie sicher das Modell ist.",
		none: "Kein Modell",
		gone: (model) => `${model} · nicht verfügbar`,
		paused: (time, why) => `Pause bis ${time}, nach drei Fehlern hintereinander: ${why}`,
	},
});
