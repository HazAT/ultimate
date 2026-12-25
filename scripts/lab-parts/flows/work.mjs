export default {
	about: "an agent reads, runs commands (one fails) and answers",
	run: async (t) => {
		const scene = await t.open({ place: "new" });
		await scene.run("prompt WORK please");
		await scene.run("wait Hello undefined");
		await scene.run("wait 1 failed");
	},
};
