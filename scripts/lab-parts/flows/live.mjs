export default {
	about: "a Viewer sees the owner's message and the answer while it streams",
	run: async (t) => {
		const scene = await t.open({ place: "new", people: ["Owner", "Viewer"] });
		await scene.run("Owner: prompt SLOW please");
		await scene.run("Viewer: wait SLOW please");
		await scene.run("Viewer: wait Line 1 of the slow answer.");
		// Still running: the owner's Stop button is there.
		await scene.run("Owner: wait [data-composer-stop]");
		await scene.run("shot streaming");
		await scene.run("wait Line 12 of the slow answer.");
	},
};
