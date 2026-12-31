// What an agent gets back from its tools shows values that look like secrets masked, on a real server: a config line that
// holds several quoted ones, as one went into a chat once, through `bash`, `read` and a script's own calls.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { answered, code, resultsOf, World } from "./world.ts";

const w = new World();
// Made up here, so that this file shows none of them: the shapes of a client id and of a client secret.
const ID = `${"0f3a9c".repeat(5)}.access`;
const SECRET = `cfast_${"Zq4x".repeat(9)}`;
const TOKEN = `ghp_${"b7".repeat(18)}`;
const PASSWORD = `${"Ab3!".repeat(3)}x9`;
const LINES = [
	"[mcp_servers.docs]",
	`http_headers = { "CF-Access-Client-Id" = "${ID}", "CF-Access-Client-Secret" = "${SECRET}" }`,
	`env = { GITHUB_TOKEN = "${TOKEN}" }`,
	`db_password = "${PASSWORD}"`,
].join("\n");

before(() => w.open());
after(() => w.close());

it("masks every secret of a line in what bash, read and a script give back, and says how to use one", async () => {
	const config = join(w.folder, "config.toml");
	writeFileSync(config, `${LINES}\n`);
	const script = [
		callAnswer("bash", { command: `cat ${config}` }),
		callAnswer("read", { path: config }),
		code(`return (await tools.bash({ command: "cat ${config}" })).output`),
		// Written out in JSON, as a log may hold a config.
		code(`return JSON.stringify({ text: ${JSON.stringify(LINES)} })`),
		"Done.",
	];
	const session = await w.session(script);
	await w.say(session, "Look at the config");
	const results = resultsOf(await w.entries(session, "the calls", answered("Done.")));
	assert.equal(results.length, 4);
	for (const result of results) {
		for (const value of [ID, SECRET, TOKEN, PASSWORD]) assert.ok(!result.includes(value), `a value shows: ${result}`);
		// Quotes written out (`\"`) in a script's JSON, and once more in the stored result.
		const q = String.raw`(?:\\)*"`;
		const shown = (name: string, length: number) => new RegExp(`${name}${q} = ${q}‹masked, ${length} chars›${q}`);
		assert.match(result, shown("CF-Access-Client-Id", 37));
		assert.match(result, shown("CF-Access-Client-Secret", 42));
		assert.match(result, /GITHUB_TOKEN = (?:\\)*"‹masked, 40 chars›/);
		assert.match(result, /db_password = (?:\\)*"‹masked, 14 chars›/);
		assert.match(result, /\[mcp_servers\.docs\]/);
		assert.match(result, /without printing it/);
	}
});
