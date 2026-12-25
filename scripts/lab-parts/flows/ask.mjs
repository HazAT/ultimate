export default {
	about: "an agent asks, the owner picks an answer, the agent gets it",
	run: async (t) => {
		const scene = await t.open({ place: "new" });
		await scene.run("prompt ASK me");
		await scene.run("wait [data-ask-card]");
		await scene.run("click Good morning");
		await scene.run("click [data-ask-send]");
		await scene.run("wait [data-ask-send=undo]");
		await scene.run("wait Thank you, I use that."); // After the moment to undo.
		await scene.run("wait [data-ask-reply]");
	},
};
