// A small git repository to try a project on: a greeting and a check that imports it.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Makes the repository in `folder`; runs git there. */
export function scratchRepository(folder) {
	mkdirSync(folder, { recursive: true });
	const git = (...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8" }).trim();
	git("init", "-q", "-b", "main");
	git("config", "user.name", "Scratch");
	git("config", "user.email", "scratch@localhost");
	writeFileSync(join(folder, "README.md"), "# Greeter\n\nPrints a greeting. `node check.mjs` checks it.\n");
	writeFileSync(join(folder, "greet.mjs"), "export const greet = (name) => `Hello ${name}`;\n");
	writeFileSync(
		join(folder, "check.mjs"),
		'import assert from "node:assert/strict";\nimport { greet } from "./greet.mjs";\nassert.match(greet("Ann"), /Ann/);\nconsole.log("check ok");\n',
	);
	git("add", "-A");
	git("commit", "-qm", "Start");
	return git;
}
