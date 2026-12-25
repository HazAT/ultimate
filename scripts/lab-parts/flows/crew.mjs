import { ourContract } from "../../contracts.mjs";

const script = (command) => [
	{
		think: "The checks take a while, so I run them in the background.",
		calls: [{ name: "codemode", args: { code: `return await tools.ultimate__crew__tools__test(${JSON.stringify({ command })})` } }],
	},
	{ say: "The test runs, I wait for its result." },
	{ say: "The result woke me." },
];

export default {
	about: "background test runs, one passing and one failing, wake the agent",
	run: async (t) => {
		const crew = await ourContract("crew");
		if (crew === undefined) return "skipped: this checkout has no ultimate.crew";
		// The exit code is computed, so that the page shows "exit 7" only as the result.
		for (const [command, words] of [
			["node check.mjs", "Passed in"],
			["exit $((3 + 4))", ": exit 7"],
		]) {
			const session = await t.session();
			const { answer } = await t.ask(session, `SCRIPT ${JSON.stringify(script(command))}`, { wake: crew.TestResult.kind });
			if (answer !== "The result woke me.") throw new Error(`the agent said: ${answer}`);
			await (await t.open({ place: `/at/w/${session}` })).run(`wait ${words}`);
		}
	},
};
