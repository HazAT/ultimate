import { ourContract } from "../../contracts.mjs";

export default {
	about: "a thread from an answer, and a note from it to the main chat",
	run: async (t) => {
		if ((await ourContract("threads")) === undefined) return "skipped: this checkout has no ultimate.threads";
		const session = await t.session();
		await t.ask(session, "hi");
		const scene = await t.open({ place: `/at/w/${session}` });
		await scene.run("click [data-threads-start]");
		await scene.run("click [data-threads-thread] [data-composer] [contenteditable=true]");
		await scene.run("type WORK in the thread");
		await scene.run("click [data-threads-thread] [data-composer-send]");
		await scene.run("wait 1 failed");
		await scene.run("click [data-threads-note]");
		await scene.run("click [data-threads-note-text]");
		await scene.run("type ASK about it");
		await scene.run("click [data-threads-send]");
		await scene.run("wait [data-threads-brought]:not([data-threads-thread] *)"); // In the main chat, not the thread.
		await scene.run("wait [data-ask-card]");
	},
};
