// A repository that is itself a plugin, as Pi Roam's scaffold makes one: its landings load, and hold up no other's.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { commit, git, newRepository } from "../../branches/test/world.ts";
import { land, openWith, rowsIn, runtime, w } from "./landed.ts";

afterEach(() => w.close());

const code = (version: number) =>
	`import { defineFacet } from "@earendil-works/pi-roam/v1";\nexport const version = ${version};\nexport default defineFacet(() => void globalThis.setTimeout(() => version, 0));\n`;

it("loads a plugin at the top of its repository, and another repository's landing with it", async () => {
	let top = "";
	await openWith((base) => {
		top = join(base, "top");
		mkdirSync(top);
		newRepository(top);
		const manifest = { name: "test.top", version: "0.1.0", title: "Top", description: "At the top." };
		writeFileSync(join(top, "plugin.json"), JSON.stringify(manifest));
		writeFileSync(join(top, "server.ts"), code(1));
		git(top, "add", ".");
		git(top, "commit", "--quiet", "-m", "plugin");
		return [top];
	});
	await w.anew([], { folder: top });
	const row = (folder: string) => rowsIn(w).find((each) => each.folder === folder);
	const until = async (done: () => boolean) => {
		while (!done()) await new Promise((next) => setTimeout(next, 100));
	};
	const title = (name: string) =>
		runtime.plugins.rows().all.find((each) => each.manifest?.name === name)?.manifest?.title;

	const mine = commit(top, "server.ts", code(2));
	const theirs = land("agent/plugin.json", (text) => text.replace('"title": "', '"title": "New '));
	const other = rowsIn(w).find((each) => each.folder !== top)!.folder;
	await until(() => row(other)?.commit === theirs);
	await until(() => row(top)?.commit === mine);
	await until(() => title("ultimate.agent") === "New Ultimate core");
	const manifest = { name: "test.top", version: "0.1.0", title: "New top", description: "At the top." };
	const renamed = commit(top, "plugin.json", JSON.stringify(manifest));
	await until(() => row(top)?.commit === renamed && title("test.top") === "New top");
	assert.deepEqual(w.server.errors, []);
});
