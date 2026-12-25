export default {
	about: "a refused model request shows in the page; a broken stream is tried again",
	run: async (t) => {
		const refused = await t.open({ place: "new" });
		await refused.run("prompt FAIL please");
		await refused.run("wait The scripted model refuses this request.");
		const cut = await t.open({ place: "new" });
		await cut.run("prompt CUT please");
		await cut.run("wait This answer stops in the");
		await cut.run("wait The second try got through.");
	},
};
