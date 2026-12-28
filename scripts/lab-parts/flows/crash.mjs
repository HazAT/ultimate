import { fault } from "../faults.mjs";

/** What the page says of each answer that was cut off, in order. */
const cuts = (page) =>
	page.locator("[data-transcript-marker=stopped] > :first-child").evaluateAll((all) =>
		all.map((each) => {
			const said = getComputedStyle(each, "::after").content;
			return said === "none" ? each.textContent : said.replaceAll('"', "");
		}),
	);

export default {
	about: "a run goes on after its worker, then the server, was killed; only a person's stop says Stopped",
	expect: ["ERR_CONNECTION_REFUSED", "WebSocket connection to", "was killed", "SIGKILL"],
	run: async (t) => {
		const session = await t.session();
		const scene = await t.open({ place: `/at/w/${session}` });
		await scene.run("prompt SLOW please");
		await scene.run("wait Line 1 of the slow answer.");
		await fault(t.lab, "kill-worker", session);
		await scene.run("wait Line 12 of the slow answer.");
		await fault(t.lab, "kill-server");
		await fault(t.lab, "start-server");
		await scene.run("prompt still there?");
		await scene.run("wait Understood.");
		await scene.run("prompt SLOW again");
		// Its first thought, not only the line of a run at work: a stop before the model's first word leaves no answer to
		// mark as Stopped.
		await scene.run("wait I take my time");
		await scene.run("click [data-composer-stop]");
		await scene.run("wait [data-row-key^=stop]:last-child");
		const said = (await cuts(scene.page("Owner"))).join(" | ");
		if (said !== "Interrupted, then went on by itself | Stopped") throw new Error(`the page says: ${said}`);
	},
};
