export default {
	about: "home opens @ultimate's chat, on a phone too; the start screen keeps its own address",
	run: async (t) => {
		const { ultimate } = t.lab.sessions;
		for (const size of ["desktop", "phone"]) {
			const scene = await t.open({ place: "home", people: ["Owner", "Participant", "Viewer"], size });
			await scene.run("wait [data-composer], [data-coding-app] main");
			for (const person of ["Owner", "Participant", "Viewer"]) await scene.page(person).waitForURL((at) => at.pathname.endsWith(ultimate));
		}
		const start = await t.open({ place: "/?app=pi.coding.app" });
		await start.run("wait [data-coding-start]");
		await t.open({ place: "project", size: "phone", theme: "dark" }).then((scene) => scene.run("wait greeter"));
	},
};
