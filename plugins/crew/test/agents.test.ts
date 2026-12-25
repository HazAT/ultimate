// What sessions' agents get: the sections where they belong, and the guard on @ultimate.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { ULTIMATE } from "../../agent/prompt.ts";
import { EDITING_PRINCIPLES, PRINCIPLES } from "../prompt.ts";
import { answered, code, resultsOf, World } from "./world.ts";

const w = new World();
before(() => w.open());
after(() => w.close());

const tagged = (key: string, text: string) => `<${key}>\n${text}\n</${key}>`;

it("gives the principles to a project with @ultimate, @ultimate alone its own section and the guard", async () => {
	const before = await w.session(["Hello."]);
	await w.say(before, "Hi");
	await w.entries(before, "an answer", answered("Hello."));
	let sections = await w.sections(before);
	assert.equal(sections.has("principles"), false);

	const write = (file: string) => callAnswer("write", { path: join(w.folder, file), content: "x" });
	const nested = `return await tools.write({ path: ${JSON.stringify(join(w.folder, "nested"))}, content: "x" })`;
	const ultimate = await w.ultimate();
	const model = await w.model([write("direct"), code(nested), "I can't."]);
	await w.setModel(ultimate, model);
	await w.say(ultimate, "Change it");
	const entries = await w.entries(ultimate, "@ultimate's answer", answered("I can't."));
	sections = await w.sections(ultimate);
	assert.equal(sections.get("principles"), tagged("principles", PRINCIPLES));
	assert.equal(sections.get("ultimate"), tagged("ultimate", ULTIMATE));
	assert.equal(resultsOf(entries).filter((text) => text.includes("@ultimate doesn't edit files")).length, 2);
	assert.equal(existsSync(join(w.folder, "direct")) || existsSync(join(w.folder, "nested")), false);

	const other = await w.session([write("other"), "Written."]);
	await w.say(other, "Write it");
	await w.entries(other, "an answer", answered("Written."));
	sections = await w.sections(other);
	assert.equal(sections.get("principles"), tagged("principles", EDITING_PRINCIPLES));
	assert.equal(sections.has("ultimate"), false);
	assert.equal(existsSync(join(w.folder, "other")), true);
});
