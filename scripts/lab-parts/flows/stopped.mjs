// A branch's run fails: whoever started it hears, the owner finds it in the Inbox, has it go on, and it is gone there.
export default {
	about: "a branch whose run fails: @ultimate hears it, the owner has it try again from the Inbox, guests aren't asked",
	expect: ["model_error"],
	run: async (t) => {
		if (t.lab.sessions.ultimate === undefined) return "skipped: this checkout has no @ultimate";
		const stamp = Date.now().toString(36);
		const title = `Trip ${stamp}`;
		const scene = await t.open({ place: "ultimate", people: ["Owner", "Participant", "Viewer"] });
		await scene.run(`Owner: prompt START fail ${title}`);
		// The card in @ultimate's chat, and the row in the sidebar with its label and why. Which label is not said: an open
		// branch of an earlier flow may have the one the model asks for.
		await scene.run(`wait [data-ultimate-news][data-tone=negative]:has-text("${title}"):has-text("Stopped")`);
		const row = `[data-ultimate-state=stuck]:has-text("${title}")`;
		await scene.run(`wait ${row}:has-text("its run failed"):has([data-ultimate-label])`);
		await scene.shoot("told");
		await scene.run("click [data-coding-inbox-entry]");
		await scene.run(`Participant: never “${title}” stopped`);
		await scene.run(`Viewer: never “${title}” stopped`);
		await scene.run(`Owner: click “${title}” stopped`);
		await scene.run("Owner: wait The scripted model refuses this request.");
		await scene.shoot("asked");
		await scene.run("Owner: click [data-branches-again]");
		await scene.run(`Owner: gone “${title}” stopped`);
		// It went on, and the sidebar says so to everyone.
		await scene.run(`gone ${row}`);
	},
};
