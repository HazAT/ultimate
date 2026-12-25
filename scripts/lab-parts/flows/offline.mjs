export default {
	about: "a page whose connection was cut catches up once it is back",
	expect: ["ERR_INTERNET_DISCONNECTED"],
	run: async (t) => {
		const session = await t.session();
		const scene = await t.open({ place: `/at/w/${session}`, people: ["Viewer"], lines: true });
		await scene.run("cut");
		await t.ask(session, "hi");
		await scene.run("never Hello from the scripted model.");
		await scene.run("back");
		await scene.run("wait Hello from the scripted model.");
	},
};
