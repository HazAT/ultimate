import { setupPlugin } from "./plugin.ts";

/** The command's own word for a plan, as a name: `max` is "Max". */
const named = (plan: string) => plan.slice(0, 1).toUpperCase() + plan.slice(1).replaceAll("_", " ");

export const messages = setupPlugin.messages({
	en: {
		app: "Ultimate Home",
		piRoamHome: "Pi Roam Home",
		broken: "Ultimate's Home can't be shown. Every app is under Switch app.",
		tagline: "Your agents, one conversation per project.",
		first: "A small model also describes longer commands and a session's first message in a few words: through Radius or OpenAI Codex if connected, else through your chats' provider if one fits. Settings, Functions turns it off.",
		welcome: (name: string) => `Welcome, ${name}`,
		projects: "Projects",
		ultimateLine: "Start here: say what you want to do. It runs this Pi with you and knows how it all works.",
		makeUltimateLine: "There is none on this Pi yet. Make it, and start here.",
		gettingReady: "Getting ready…",
		projectLine: "Open its @ultimate",
		projectPlain: "Open the project",
		newProject: "New project",
		newProjectLine: "Pick its folder, the rest sets itself up",
		noProjects: "Nothing here is shared with you yet.",
		model: (name: string) => `New sessions start with ${name}.`,
		instead:
			"This login doesn't list the model Ultimate would start with, so it is the one the provider offers first.",
		small: (name: string, provider: string) =>
			`${name}${provider === "" ? "" : ` through ${provider}`} gets longer commands and a session's first message, to describe them in a few words.`,
		smallNone:
			"Longer commands and new sessions are not described in a few words: neither Radius nor OpenAI Codex offers a small model here, and none is surely of the same provider and company as the model of new sessions.",
		rest: "Model providers, Radius, backups and all else of this Pi are in its settings.",
		settings: "Settings",
		choose: "Choose one",
		change: "Change",
		done: "Done",
		chooseTitle: "Choose how Ultimate thinks",
		chooseLine:
			"What this machine has comes first. One press sets it up, with the model Ultimate and its agents start on.",
		recommended: "Recommended",
		claudePlan: (plan: string) =>
			`${plan === "" ? "It answers with its own login" : `It answers with its own login, on the ${named(plan)} plan`}. Everybody who may write to agents here uses it too.`,
		claudeUse: "Use Claude Code",
		claudeChecking: "Looking for the claude command on this machine…",
		claudeMissing: "Not installed on this machine. Install it and log in, in a terminal there, then check again:",
		claudeOut: "Installed, but not logged in. Run this in a terminal on this machine, then check again:",
		claudeTerms:
			"Under the hood, Ultimate pipes its agents' requests through the claude command, with your login, so they count against your plan's limits. Anthropic wants other tools to use an API key instead and may stop this, but it works right now.",
		checkAgain: "Check again",
		claudeNoModels: "It is logged in and listed no models. Check again in a moment.",
		claudeUnknown: "It didn't say whether it is logged in.",
		claudeConflict: (variables: string) =>
			`This Pi was started with ${variables}, which makes Claude Code log in or be paid another way. Start it without.`,
		chatgptTitle: "ChatGPT",
		chatgptLine: "The codex command is logged in here. Sign in once more for Ultimate, with your ChatGPT plan.",
		chatgptKey: "Sign in with ChatGPT",
		googleTitle: "Google AI Ultra",
		googleLine:
			"Antigravity is on this machine. With a Google AI Ultra plan, sign in with Google. It is a pilot until 9 January 2027.",
		googleKey: "Sign in with Google",
		waiting: "Waiting for you to sign in…",
		cancel: "Cancel",
		signedIn: "Signed in",
		terms: "ChatGPT and Google AI Ultra sign in as Pi, which OpenAI and Google allow for plans in other apps.",
		pickProvider: "Choose a model provider",
		orProvider: "Or choose another model provider",
		noModels: (provider: string) =>
			`${provider} offers no model yet, so nothing can start. Add one on its Models page.`,
		models: "Models",
		greeting: "Greeting",
		helloProject: "Hi, I'm this project's @ultimate",
		greetProject:
			"Tell me here what you want done. I hand the work to agents you can watch in the sidebar, check what comes back and remember what we decide.",
		askWhat: "What can you do here?",
		askWhatLine: "How we work together, in a few sentences",
		askWhatWords: "What can you do in this project, and how do we work together?",
		askLook: "Look at this project",
		askLookLine: "What it is, and what I would do first",
		askLookWords:
			"Look at this project and tell me what you see: what it is, how it is built and tested, and what you would do first. Change nothing yet.",
		askWork: "Start a first piece of work",
		askWorkLine: "You finish the sentence",
		askWorkWords: "Please start on this: ",
		askChecks: "Add checks",
		askChecksLine: "Changes land untested until there are some",
		askChecksWords: "This repository has no checks yet. Find out which commands fit, try them, and set them.",
		helloPi: "Hi, I'm Ultimate",
		greetPi:
			"I look after this whole Pi with you: projects, agents, models, settings. Work on a project goes to that project's own @ultimate, and I tell you what became of it.",
		startProject: "Start a new project",
		startProjectLine: "A folder, a repository's address, or both",
		startProjectWords: "Please set up a new project. Its folder, its repository's address, or both: ",
		askWaits: "What is waiting for me?",
		askWaitsLine: "Questions and approvals, in every project",
		askWaitsWords: "What is waiting for me, in all projects? Start with what holds up others.",
		askBroken: "Is anything broken?",
		askBrokenLine: "Plugins, sessions and landings",
		askBrokenWords:
			"Is anything broken on this Pi? Look at the plugins, the sessions and the landings, and tell me what you would repair first.",
		askHow: "How does all this work?",
		askHowLine: "Ultimate and Pi Roam, explained briefly",
		askHowWords:
			"How does all this work? Explain in a few sentences what you do, what a project's @ultimate does, and what I see in the sidebar.",
		youSend: "A question goes into the message box first. Nothing is sent until you send it.",
		onlyRead: "You can read along here. To write, you need another role.",
		noModelChosen: "Nobody can answer yet: no model is chosen. Choose one at the message box.",
		noProvider: "Nobody can answer yet: this Pi has no model provider.",
		noProviderAsk: "Nobody can answer yet: this Pi has no model provider. An owner can add one.",
	},
	de: {
		app: "Ultimate Home",
		piRoamHome: "Pi Roam Home",
		broken: "Ultimates Startseite lässt sich nicht zeigen. Alle Apps stehen unter „App wechseln“.",
		tagline: "Deine Agenten, ein Gespräch pro Projekt.",
		first: "Ein kleines Modell beschreibt auch längere Befehle und die erste Nachricht einer Sitzung in wenigen Worten: über Radius oder OpenAI Codex, wenn verbunden, sonst über den Anbieter deiner Chats, wenn eines passt. Abschalten lässt es sich in den Einstellungen unter Funktionen.",
		welcome: (name: string) => `Willkommen, ${name}`,
		projects: "Projekte",
		ultimateLine:
			"Beginne hier: Sag, was du tun willst. Es betreibt diesen Pi mit dir und weiß, wie alles funktioniert.",
		makeUltimateLine: "Auf diesem Pi gibt es noch keines. Lege es an und beginne hier.",
		gettingReady: "Wird vorbereitet…",
		projectLine: "Sein @ultimate öffnen",
		projectPlain: "Das Projekt öffnen",
		newProject: "Neues Projekt",
		newProjectLine: "Wähle seinen Ordner, der Rest richtet sich selbst ein",
		noProjects: "Hier ist noch nichts mit dir geteilt.",
		model: (name: string) => `Neue Sitzungen beginnen mit ${name}.`,
		instead:
			"Dieses Login bietet das Modell nicht an, mit dem Ultimate beginnen würde, deshalb ist es das, das der Anbieter zuerst nennt.",
		small: (name: string, provider: string) =>
			`${name}${provider === "" ? "" : ` über ${provider}`} bekommt längere Befehle und die erste Nachricht einer Sitzung, um sie in wenigen Worten zu beschreiben.`,
		smallNone:
			"Längere Befehle und neue Sitzungen werden nicht in wenigen Worten beschrieben: Weder Radius noch OpenAI Codex bietet hier ein kleines Modell, und keines ist sicher vom selben Anbieter und Hersteller wie das Modell neuer Sitzungen.",
		rest: "Modellanbieter, Radius, Backups und alles andere dieses Pi stehen in seinen Einstellungen.",
		settings: "Einstellungen",
		choose: "Eines wählen",
		change: "Ändern",
		done: "Fertig",
		chooseTitle: "Wähle, womit Ultimate denkt",
		chooseLine:
			"Was dieser Rechner hat, steht zuerst. Ein Druck richtet es ein, mit dem Modell, mit dem Ultimate und seine Agenten beginnen.",
		recommended: "Empfohlen",
		claudePlan: (plan: string) =>
			`${plan === "" ? "Es antwortet mit seinem eigenen Login" : `Es antwortet mit seinem eigenen Login, über das Abo „${named(plan)}“`}. Alle, die hier Agenten schreiben dürfen, nutzen es mit.`,
		claudeUse: "Claude Code verwenden",
		claudeChecking: "Suche den Befehl claude auf diesem Rechner…",
		claudeMissing:
			"Auf diesem Rechner nicht installiert. Installiere es und melde dich an, in einem Terminal dort, und prüfe dann erneut:",
		claudeOut:
			"Installiert, aber nicht angemeldet. Führe das in einem Terminal auf diesem Rechner aus und prüfe dann erneut:",
		claudeTerms:
			"Im Hintergrund leitet Ultimate die Anfragen seiner Agenten durch den Befehl claude, mit deinem Login, sie zählen also gegen die Limits deines Abos. Anthropic will, dass andere Programme stattdessen einen API-Schlüssel nutzen, und kann das unterbinden, doch im Moment funktioniert es.",
		checkAgain: "Erneut prüfen",
		claudeNoModels: "Es ist angemeldet und hat keine Modelle genannt. Prüfe es gleich noch einmal.",
		claudeUnknown: "Es hat nicht gesagt, ob es angemeldet ist.",
		claudeConflict: (variables: string) =>
			`Dieser Pi wurde mit ${variables} gestartet. Damit meldet sich Claude Code anders an oder wird anders bezahlt. Starte ihn ohne.`,
		chatgptTitle: "ChatGPT",
		chatgptLine:
			"Der Befehl codex ist hier angemeldet. Melde dich für Ultimate noch einmal an, mit deinem ChatGPT-Abo.",
		chatgptKey: "Mit ChatGPT anmelden",
		googleTitle: "Google AI Ultra",
		googleLine:
			"Antigravity ist auf diesem Rechner. Mit einem Google-AI-Ultra-Abo meldest du dich bei Google an. Es ist ein Pilot bis zum 9. Januar 2027.",
		googleKey: "Mit Google anmelden",
		waiting: "Wartet auf deine Anmeldung…",
		cancel: "Abbrechen",
		signedIn: "Angemeldet",
		terms: "ChatGPT und Google AI Ultra melden sich als Pi an, was OpenAI und Google für Abos in anderen Apps erlauben.",
		pickProvider: "Wähle einen Modellanbieter",
		orProvider: "Oder wähle einen anderen Modellanbieter",
		noModels: (provider: string) =>
			`${provider} bietet noch kein Modell an, daher kann nichts beginnen. Füge eines auf seiner Seite Modelle hinzu.`,
		models: "Modelle",
		greeting: "Begrüßung",
		helloProject: "Hallo, ich bin das @ultimate dieses Projekts",
		greetProject:
			"Sag mir hier, was du erledigt haben willst. Ich gebe die Arbeit an Agenten, denen du in der Seitenleiste zusehen kannst, prüfe, was zurückkommt, und merke mir, was wir entscheiden.",
		askWhat: "Was kannst du hier?",
		askWhatLine: "Wie wir zusammenarbeiten, in ein paar Sätzen",
		askWhatWords: "Was kannst du in diesem Projekt, und wie arbeiten wir zusammen?",
		askLook: "Sieh dir dieses Projekt an",
		askLookLine: "Was es ist und was ich zuerst täte",
		askLookWords:
			"Sieh dir dieses Projekt an und sag mir, was du siehst: was es ist, wie es gebaut und getestet wird und was du zuerst tun würdest. Ändere noch nichts.",
		askWork: "Eine erste Arbeit beginnen",
		askWorkLine: "Du schreibst den Satz zu Ende",
		askWorkWords: "Bitte fang damit an: ",
		askChecks: "Prüfungen hinzufügen",
		askChecksLine: "Bis dahin landen Änderungen ungetestet",
		askChecksWords:
			"Dieses Repository hat noch keine Prüfungen. Finde heraus, welche Befehle passen, probiere sie aus und trag sie ein.",
		helloPi: "Hallo, ich bin Ultimate",
		greetPi:
			"Ich kümmere mich mit dir um diesen ganzen Pi: Projekte, Agenten, Modelle, Einstellungen. Arbeit an einem Projekt geht an dessen eigenes @ultimate, und ich sage dir, was daraus wurde.",
		startProject: "Ein neues Projekt beginnen",
		startProjectLine: "Ordner, Adresse eines Repositorys oder beides",
		startProjectWords:
			"Bitte richte ein neues Projekt ein. Sein Ordner, die Adresse seines Repositorys oder beides: ",
		askWaits: "Was wartet auf mich?",
		askWaitsLine: "Fragen und Freigaben, in allen Projekten",
		askWaitsWords: "Was wartet auf mich, in allen Projekten? Beginne mit dem, was andere aufhält.",
		askBroken: "Ist etwas kaputt?",
		askBrokenLine: "Plugins, Sitzungen und Landungen",
		askBrokenWords:
			"Ist auf diesem Pi etwas kaputt? Sieh dir die Plugins, die Sitzungen und die Landungen an und sag mir, was du zuerst reparieren würdest.",
		askHow: "Wie funktioniert das alles?",
		askHowLine: "Ultimate und Pi Roam, kurz erklärt",
		askHowWords:
			"Wie funktioniert das alles? Erkläre in ein paar Sätzen, was du tust, was das @ultimate eines Projekts tut und was ich in der Seitenleiste sehe.",
		youSend: "Eine Frage kommt erst ins Nachrichtenfeld. Gesendet wird sie erst, wenn du sie sendest.",
		onlyRead: "Du kannst hier mitlesen. Zum Schreiben brauchst du eine andere Rolle.",
		noModelChosen: "Noch kann niemand antworten: Es ist kein Modell gewählt. Wähle eines am Nachrichtenfeld.",
		noProvider: "Noch kann niemand antworten: Dieser Pi hat keinen Modellanbieter.",
		noProviderAsk:
			"Noch kann niemand antworten: Dieser Pi hat keinen Modellanbieter. Ein Besitzer kann einen hinzufügen.",
	},
});
