import { ourContract } from "../../contracts.mjs";

const call = (verb, args) => `await tools.ultimate__goals__goals__${verb}(${JSON.stringify(args)})`;
const script = (code, say) => `SCRIPT ${JSON.stringify([{ calls: [{ name: "codemode", args: { code } }] }, { say }])}`;

export default {
	about: "a Participant starts a proposed goal and one from chat, a Viewer follows, an automation starts none",
	run: async (t) => {
		if ((await ourContract("goals")) === undefined) return "skipped: this checkout has no ultimate.goals";
		const { ultimate } = t.lab.sessions;
		if (ultimate === undefined) return "skipped: this checkout has no @ultimate";
		const text = `Greet in ${Date.now().toString(36)}`;
		const scene = await t.open({ place: "ultimate", people: ["Participant", "Viewer"] });
		await t.ask(ultimate, script(call("propose", { text, criteria: ["It greets"], why: "Try it." }), "Proposed."));
		// Its own card: an earlier proposal may still be on the page.
		const card = `[data-reveal-border]:has-text("${text}")`;
		await scene.run(`Participant: click ${card} [data-goals-hands-off]`);
		await scene.run(`Participant: click ${card} [data-goals-start]`);
		// The card starts folded.
		await scene.run(`click [data-goals-card=open]:has-text("${text}") > header button`);
		await scene.run("wait Hands-off for Participant");
		await scene.run("Viewer: never [data-goals-start]");
		const done = [call("met", { n: 1 }), call("finish", { outcome: "met", summary: "It greets now." })].join(";\n");
		const { answer } = await t.ask(ultimate, script(done, "Met."));
		if (answer !== "Met.") throw new Error(`@ultimate said: ${answer}`);
		await scene.run(`wait [data-goals-card=met]:has-text("${text}")`);
		await scene.run(`click [data-goals-card=met]:has-text("${text}") > header button >> nth=-1`);
		await scene.run("wait It greets now.");
		await scene.run("Viewer: click Goals");
		await scene.run("Viewer: wait [data-goals-ended]");
		await scene.run("Viewer: never [data-goals-new]");

		const asked = `Say hello in ${Date.now().toString(36)}`;
		const start = (text) => call("start", { text, criteria: ["It says hello"], handsOff: true });
		await scene.run(`Participant: prompt ${asked}, hands-off while I am away. ${script(start(asked), "On it.")}`);
		await scene.run(`Participant: wait [data-goals-card=open]:has-text("${asked}")`);
		// The Viewer has the Goals page open.
		await scene.run("wait Hands-off for Participant");
		await scene.run("Participant: click Open goal");
		await scene.run("Participant: click [data-goals-end]");
		await scene.run("Participant: click [data-things-confirm-go]");
		await scene.run(`Participant: wait [data-goals-card=ended]:has-text("${asked}")`);

		const automations = await ourContract("automations");
		const woken = { name: "Try", text: script(start("Nobody asked for this"), "It was refused."), in: "2s" };
		const set = `return await tools.ultimate__automations__schedule__create(${JSON.stringify(woken)})`;
		const tried = await t.ask(ultimate, script(set, "Set."), { wake: automations.Fired.kind });
		const last = tried.toolCalls.at(-1);
		if (!/not only a person's messages/.test(last?.result ?? "")) throw new Error(`an automation's run: ${last?.result}`);
		await scene.run("Viewer: never [data-goals-open]");
	},
};
