export default {
	about: "a Participant may write in a session, a Viewer only reads it",
	run: async (t) => {
		const session = await t.session();
		await t.ask(session, "hi");
		const scene = await t.open({ place: `/at/w/${session}`, people: ["Participant", "Viewer"] });
		await scene.run("wait Hello from the scripted model.");
		await scene.run("Participant: prompt WORK for the Participant");
		await scene.run("wait WORK for the Participant");
		await scene.run("wait 1 failed"); // The agent's answer to them, unlike the one to the owner before.
		await scene.run("Participant: say a word among people");
		await scene.run("Viewer: wait a word among people");
		await scene.run("Viewer: never [data-composer-send]");
	},
};
