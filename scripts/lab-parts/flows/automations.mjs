import { ourContract } from "../../contracts.mjs";

const create = `return await tools.ultimate__automations__schedule__create({ name: "Reminder", text: "Look again now.", in: "2s" })`;
const SCRIPT = [{ calls: [{ name: "codemode", args: { code: create } }] }, { say: "I set a reminder." }, { say: "The reminder woke me." }];

export default {
	about: "an agent sets a reminder, which wakes it",
	run: async (t) => {
		const automations = await ourContract("automations");
		if (automations === undefined) return "skipped: this checkout has no ultimate.automations";
		const session = await t.session();
		const { answer } = await t.ask(session, `SCRIPT ${JSON.stringify(SCRIPT)}`, { wake: automations.Fired.kind });
		if (answer !== "The reminder woke me.") throw new Error(`the agent said: ${answer}`);
		await t.open({ place: `/at/w/${session}` });
	},
};
