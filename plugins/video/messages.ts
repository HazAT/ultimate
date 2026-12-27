import { videoPlugin } from "./plugin.ts";

export const messages = videoPlugin.messages({
	en: {
		kindTitle: "Video",
		note: "Agents watch video files on the machine they work on: frames with their seconds, and what is said, written down on this Pi's machine by voice mode's speech model. The frames go to the agent's model provider, as screenshots do.",
		hidden: "Disabled here: agents here and below watch no videos.",
		toolView: "Watch a video",
		toolViewLine: "Sound is written down only where voice mode has its speech models",
	},
	de: {
		kindTitle: "Video",
		note: "Agenten sehen sich Videodateien auf dem Rechner an, auf dem sie arbeiten: Bilder mit ihren Sekunden, und was gesagt wird, auf dem Rechner dieses Pi vom Sprachmodell des Sprachmodus aufgeschrieben. Die Bilder gehen an den Anbieter des Modells, wie Bildschirmfotos.",
		hidden: "Hier ausgeschaltet: Agenten hier und darunter sehen keine Videos an.",
		toolView: "Ein Video ansehen",
		toolViewLine: "Ton wird nur aufgeschrieben, wo der Sprachmodus seine Sprachmodelle hat",
	},
});
