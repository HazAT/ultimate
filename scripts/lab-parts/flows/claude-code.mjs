export default {
	about: "a provider of the claude command (a stand-in) is made by clicking, and a session answers through it",
	run: async (t) => {
		const scene = await t.open({ place: `/at/w/${t.lab.project}/settings`, people: ["Owner"] });
		await scene.run("click New here");
		await scene.run("type Claude Code");
		await scene.run("click [data-things-make='ultimate.claude-code.models']");
		await scene.run("wait [data-claude-status=ready]");
		await scene.run("wait Logged in · Max plan");
		await scene.shoot("claude-settings");
		await scene.run(`open /at/w/${await t.session()}`);
		await scene.run("click [data-providers-model-trigger]");
		// Typed before the search has the focus, the words are lost.
		await scene.run("wait [data-providers-models] input:focus");
		await scene.run("type Opus 5.6");
		await scene.run("gone [data-providers-model=claude-haiku-5-5]");
		await scene.shoot("claude-picker");
		await scene.run("click [data-providers-model=claude-opus-5-6]");
		// A message sent before the choice shows goes to the model before.
		await scene.run("wait [data-providers-model-trigger]:has-text('Claude Opus 5.6')");
		await scene.run('prompt TOOL mcp__pi__bash {"command":"echo by-$((40+2))-hand"}');
		await scene.run("wait result: by-42-hand");
	},
};
