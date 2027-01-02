// What landed with other npm packages: they are installed before it is loaded. A real server whose plugins are a git
// repository, commits straight on `main`, and packages that are tarballs in the repository, so that npm needs no network.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { type ApplyRecord, BACKGROUND_CONTEXT as context, type SessionId, until } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { RepositoryKind } from "../../branches/contract.ts";
import { git, World } from "../../branches/test/world.ts";
import { installPackages, ownNpm } from "../packages.ts";
import { makeUltimate, rowsIn } from "./landed.ts";

let w: World;
/** The plugins' folder, and another repository with a plugin. */
let plugins: string;
let second: string;
let ultimate: SessionId;

/** What the plugins under test say, by plugin: they are evaluated in this process. */
const said = globalThis as { greeted?: Record<string, string> };

/** Makes `folder` a repository with the packages `asks` and nothing installed. */
function repository(folder: string): void {
	git(folder, "init", "--quiet", "-b", "main");
	git(folder, "config", "user.name", "Test");
	git(folder, "config", "user.email", "test@example.com");
	land(folder);
}

/** Commits all of `folder`; the commit. */
function land(folder: string): string {
	git(folder, "add", ".");
	git(folder, "commit", "--quiet", "--allow-empty", "-m", "land");
	return git(folder, "rev-parse", "HEAD");
}

/**
 * The plugins whose own files, followed through every relative import as `scripts/core-tests.mjs` does, use a package of the
 * real `package.json`: these tests install none of those, which would come from the network.
 */
const needPackages = (() => {
	const root = fileURLToPath(new URL("../..", import.meta.url));
	const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	const packages = new Set(Object.keys(manifest.dependencies ?? {}));
	const imports = /(?:\bfrom|\bimport|\bimport\()\s*["']([^"']+)["']/g;
	return (manifest.chord.plugins as string[]).filter((name) => {
		const own = readdirSync(join(root, name), { recursive: true, encoding: "utf8" });
		const seen = new Set(
			own.filter((file) => /\.tsx?$/.test(file) && !file.startsWith("test/")).map((file) => join(root, name, file)),
		);
		for (const file of seen)
			for (const [, path = ""] of readFileSync(file, "utf8").matchAll(imports)) {
				const next = resolve(dirname(file), path);
				if (path.startsWith(".")) {
					if (/\.tsx?$/.test(path) && existsSync(next)) seen.add(next);
				} else if (packages.has(/^(?:@[^/]+\/)?[^/]+/.exec(path)![0])) return true;
			}
		return false;
	});
})();

/** Has package.json and the lock file in `folder` ask for `greeting` in `version`; `bad`: not what its tarball holds. */
function ask(folder: string, version: string | undefined, { bad = false, own = "0.1.0" } = {}): void {
	const file = `greeting-${version}.tgz`;
	const dependencies: Record<string, string> = version === undefined ? {} : { greeting: `file:${file}` };
	const packages: Record<string, unknown> = { "": { version: own, dependencies } };
	if (version !== undefined) {
		const from = join(w.base, `greeting-${version}`);
		mkdirSync(join(from, "package"), { recursive: true });
		const manifest = { name: "greeting", version, type: "module", exports: "./index.js" };
		writeFileSync(join(from, "package/package.json"), JSON.stringify(manifest));
		writeFileSync(join(from, "package/index.js"), `export const greeting = "hello ${version}";\n`);
		// Packed again, it would be another one.
		if (!existsSync(join(folder, file))) execFileSync("tar", ["-czf", join(folder, file), "-C", from, "package"]);
		const hash = createHash("sha512").update(bad ? "other" : readFileSync(join(folder, file)));
		const integrity = `sha512-${hash.digest("base64")}`;
		packages["node_modules/greeting"] = { version, resolved: `file:${file}`, integrity };
	}
	const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
	const { devDependencies: _, overrides: __, peerDependencies: ___, ...rest } = manifest;
	const chord = { plugins: rest.chord.plugins.filter((name: string) => !needPackages.includes(name)) };
	writeFileSync(join(folder, "package.json"), JSON.stringify({ ...rest, chord, version: own, dependencies }));
	const lock = { name: rest.name, version: own, lockfileVersion: 3, requires: true, packages };
	writeFileSync(join(folder, "package-lock.json"), JSON.stringify(lock));
}

/** Has the server code in `file` say what `greeting` exports. */
function use(file: string, plugin: string): void {
	const code = readFileSync(file, "utf8");
	const greet = `(globalThis as any).greeted = { ...(globalThis as any).greeted, ${plugin}: greeting };`;
	writeFileSync(file, `import { greeting } from "greeting";\n${code}\n${greet}\n`);
}

const installed = (folder: string) => {
	const file = join(folder, "node_modules/greeting/package.json");
	return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).version : undefined;
};

beforeEach(async () => {
	delete said.greeted;
	w = new World();
	const settings = { folder: "" };
	await w.open(["true"], settings, (all) => {
		plugins = all[0]!;
		settings.folder = plugins;
		ask(plugins, undefined);
		repository(plugins);
		second = join(w.base, "second");
		mkdirSync(join(second, "other"), { recursive: true });
		writeFileSync(join(second, ".gitignore"), "node_modules/\n");
		writeFileSync(
			join(second, "package.json"),
			JSON.stringify({ name: "second", type: "module", chord: { plugins: ["other"] } }),
		);
		const manifest = { name: "test.other", version: "0.1.0", title: "Other", description: "Other." };
		writeFileSync(join(second, "other/plugin.json"), JSON.stringify(manifest));
		const code = 'import { defineFacet } from "@earendil-works/pi-roam/v1";\nexport default defineFacet(() => {});\n';
		writeFileSync(join(second, "other/server.ts"), code);
		ask(second, undefined);
		repository(second);
		return testServer({ plugins: all, bases: "installed" }, context);
	});
	ultimate = await makeUltimate(w);
	await seen(plugins);
});
const { execPath } = process;
const { PATH, SHELL } = process.env;
afterEach(() => {
	process.execPath = execPath;
	process.env.PATH = PATH;
	if (SHELL === undefined) delete process.env.SHELL;
	else process.env.SHELL = SHELL;
	return w.close();
});

/** Waits until `done` answers true; `what` never coming fails the test, whose own limit would leave this running. */
async function comes(what: string, done: () => boolean): Promise<void> {
	for (const end = Date.now() + 45_000; !done(); await new Promise((next) => setTimeout(next, 100)))
		if (Date.now() > end) throw new Error(`waited 45 s for ${what}`);
}
/** Waits until the loader has nothing left to do for the newest commit of `folder`. */
function seen(folder: string): Promise<void> {
	const commit = git(folder, "rev-parse", "HEAD");
	return comes(`the loader to be done with ${commit}`, () => rowsIn(w).some((row) => row.seen === commit));
}
const greeted = (plugin: string, text: string) =>
	comes(`${plugin} to say ${text}`, () => said.greeted?.[plugin] === text);
/** Waits until the load the loader wrote down last has ended. */
async function applied(): Promise<void> {
	const row = rowsIn(w).find(({ folder }) => folder === plugins);
	const { value: runtime } = await w.server.host.registry(ServerRuntime, context);
	let last: ApplyRecord | null = null;
	const advance = (call: { readonly kind: string; readonly value?: unknown }) => {
		if (call.kind === "value") last = call.value as ApplyRecord | null;
	};
	const following = await runtime.plugins.lastApply({ advance, end: () => {} }, context);
	last ??= (following?.value ?? null) as ApplyRecord | null;
	try {
		await comes("the load to end", () => last !== null && last.appliedAt >= Number(row?.at));
	} finally {
		following?.detach();
	}
}
const settled = () =>
	w.asServer((ctx) => until(w.server.plugins, ({ dirty }) => dirty.length === 0, within("all of it loaded", ctx)));

it("installs what landed asks for before it loads it, and leaves all as it is when that fails", async () => {
	ask(plugins, "1.0.0");
	use(join(plugins, "agent/server.ts"), "agent");
	land(plugins);
	await greeted("agent", "hello 1.0.0");
	await seen(plugins);
	await settled();

	// Only a version number: npm would take the mark away.
	writeFileSync(join(plugins, "node_modules/mark"), "");
	ask(plugins, "1.0.0", { own: "0.2.0" });
	land(plugins);
	await seen(plugins);
	assert.ok(existsSync(join(plugins, "node_modules/mark")));
	// Its commit is written down before the load, which would take the next one's code with it.
	await applied();

	ask(plugins, "2.0.0", { bad: true });
	const code = readFileSync(join(plugins, "agent/server.ts"), "utf8");
	writeFileSync(join(plugins, "agent/server.ts"), `${code}(globalThis as any).greeted.new = greeting;\n`);
	const bad = land(plugins);
	const [problem] = (await w.inputs(ultimate, /could not be installed/)).filter((input) => input.includes(bad));
	assert.match(problem!, /is not loaded into this Pi/);
	assert.match(problem!, /EINTEGRITY/);
	await new Promise((next) => setTimeout(next, 5_000));
	assert.equal(said.greeted?.new, undefined);
	assert.equal(installed(plugins), "1.0.0");
	assert.ok(existsSync(join(plugins, "node_modules/mark")));
	assert.ok(!readdirSync(join(plugins, ".git")).some((name) => name.startsWith("ultimate-loader")));

	ask(plugins, "2.0.0");
	land(plugins);
	await greeted("new", "hello 2.0.0");
	await settled();
	const told = async () => (await w.inputs(ultimate, /needs|brought/)).filter((input) => /What landed as/.test(input));
	assert.equal((await told()).length, 2);

	// No plugin's own file changed: Pi Roam builds none anew.
	ask(plugins, "3.0.0");
	const only = land(plugins);
	await seen(plugins);
	const [restart] = (await w.inputs(ultimate, new RegExp(`${only} brought`))).filter((input) => input.includes(only));
	assert.match(restart!, /greeting 2\.0\.0 → 3\.0\.0/);
	assert.match(restart!, /ultimate\.agent/);
	assert.equal(installed(plugins), "3.0.0");
	assert.equal(said.greeted?.new, "hello 2.0.0");
	assert.deepEqual(w.server.errors, []);
});

it("puts back what a crash left aside, before an install that fails", async () => {
	// A repository the loader doesn't look at: it would install there itself.
	ask(second, "1.0.0", { bad: true });
	const commit = land(second);
	const old = join(second, ".git/ultimate-loader-crash/old");
	mkdirSync(join(old, "node_modules/kept"), { recursive: true });
	rmSync(join(second, "node_modules"), { recursive: true, force: true });
	const { signal } = new AbortController();
	await assert.rejects(installPackages({ folder: second, top: second, commit, loginPath: "" }, signal), /EINTEGRITY/);
	assert.ok(existsSync(join(second, "node_modules/kept")));
	assert.ok(!existsSync(old));
});

it("installs for two repositories that landed at once, and after a restart in between", async () => {
	// The test server doesn't start without a plugin it was given; as in a Pi, it does without one of this root.
	symlinkSync(second, join(w.server.userRoot, "second"));
	await w.asServer(async (ctx) => (await w.server.host.registry(ServerRuntime, context)).value.apply(ctx));
	const by = { kind: "person", person: w.owner.person } as const;
	const project = await w.asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const args = { workspace: await things.pi({}, ctx), name: "Second", input: { folder: second }, by };
		return (await makeWorkspace(things, Project, args, ctx)).workspace;
	});
	const things = await thingsStore(w.server.host, context);
	const input = { folder: second, checks: ["true"] };
	await things.make({ workspace: project, kind: RepositoryKind.name, name: "Repository", input, by }, context);
	await seen(second);

	// Neither is loaded while there is something uncommitted.
	for (const folder of [plugins, second]) {
		ask(folder, "1.0.0");
		use(
			join(folder, folder === plugins ? "agent/server.ts" : "other/server.ts"),
			folder === plugins ? "agent" : "other",
		);
		land(folder);
		writeFileSync(join(folder, folder === plugins ? "agent/mine.ts" : "other/mine.ts"), "not committed\n");
	}
	await new Promise((next) => setTimeout(next, 5_000));
	assert.deepEqual([installed(plugins), installed(second), said.greeted], [undefined, undefined, undefined]);
	rmSync(join(plugins, "agent/mine.ts"));
	rmSync(join(second, "other/mine.ts"));
	await Promise.all([greeted("agent", "hello 1.0.0"), greeted("other", "hello 1.0.0")]);
	await Promise.all([seen(plugins), seen(second)]);
	await settled();

	ask(second, "2.0.0");
	rmSync(join(second, "node_modules"), { recursive: true });
	land(second);
	writeFileSync(join(second, "other/mine.ts"), "not committed\n");
	delete said.greeted;
	w.server = await w.server.restart(context);
	await new Promise((next) => setTimeout(next, 5_000));
	assert.equal((said.greeted as Record<string, string> | undefined)?.other, undefined);
	rmSync(join(second, "other/mine.ts"));
	await greeted("other", "hello 2.0.0");
	await seen(second);
	await settled();
});

/** A script at `path`, for `sh`. */
function script(path: string, ...lines: string[]): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, ["#!/bin/sh", ...lines, ""].join("\n"), { mode: 0o755 });
}

/** The PATH with all it has but npm. */
function pathWithoutNpm(): string {
	const folders = PATH!.split(delimiter).map((folder, at) => {
		if (!existsSync(join(folder, "npm"))) return folder;
		const rest = join(w.base, `path-${at}`);
		mkdirSync(rest);
		for (const name of readdirSync(folder)) if (name !== "npm") symlinkSync(join(folder, name), join(rest, name));
		return rest;
	});
	return folders.join(delimiter);
}

it("takes the npm of the login shell where the Node has none beside it, and without any says what to do", async () => {
	const npm = ownNpm();
	assert.ok(npm, "these tests need a Node with npm beside it");
	// As a version manager's: no JavaScript. It writes down the Node it finds.
	const shims = join(w.base, "the person's tools");
	const used = join(w.base, "used");
	script(join(shims, "npm"), `command -v node >> '${used}'`, `exec node '${npm}' "$@"`);
	// The command is the last of its arguments.
	const shell = join(w.base, "shell");
	script(shell, "echo Welcome", "for last; do :; done", `PATH="$PATH:${shims}" exec /bin/sh -c "$last"`);
	const alone = join(w.base, "alone/bin/node");
	mkdirSync(dirname(alone), { recursive: true });
	symlinkSync(execPath, alone);
	process.execPath = alone;
	Object.assign(process.env, { PATH: pathWithoutNpm(), SHELL: shell });
	w.server = await w.server.restart(context);

	ask(plugins, "1.0.0");
	use(join(plugins, "agent/server.ts"), "agent");
	land(plugins);
	await greeted("agent", "hello 1.0.0");
	await seen(plugins);
	await settled();
	assert.equal(readFileSync(used, "utf8"), `${alone}\n`);

	ask(second, "1.0.0");
	const asked = { folder: second, top: second, commit: land(second) };
	const { signal } = new AbortController();
	await assert.rejects(installPackages({ ...asked, loginPath: "" }, signal), /There is no npm: .* Install Node\.js/);
	process.execPath = execPath;
	await installPackages({ ...asked, loginPath: shims }, signal);
	assert.equal(installed(second), "1.0.0");
	assert.equal(readFileSync(used, "utf8"), `${alone}\n`);
});
