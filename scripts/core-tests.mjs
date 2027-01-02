// Which plugins' tests a change needs, for `check.sh`: prints a glob of their folders for `run-tests.sh`'s PLUGINS, `*` for the whole
// core, or nothing. The reason goes to stderr. Whatever it can't work out is `*`, never fewer tests. A file of `plugins/shared`
// counts for each plugin whose files reach it, however far.
//
// The change is all that differs from where this checkout left `roam`, uncommitted and new files too. Both landers check a
// detached worktree of the repository on `roam` with the branch merged or fast-forwarded, before `roam` moves, so there it is
// exactly what lands. (The first parent of HEAD would be wrong after a fast-forward.) A clone without a branch `roam` of its own
// (`gh pr checkout`, a clone of another default branch) goes by `origin`'s or `upstream`'s; only where none is there it is `*`.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const plugins = join(root, "plugins");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const lines = (text) => text.split(/[\0\n]/).filter((line) => line !== "");
const answer = (glob, why) => {
	console.error(`Core tests: ${why}`);
	console.log(glob);
	process.exit(0);
};
const all = (why) => answer("*", `all of them, as ${why}`);

/** The files `file` imports by a relative path, or names by `new URL`: code and stylesheets. */
function importsOf(file) {
	const found = readFileSync(file, "utf8").matchAll(/(?:\bfrom|\bimport|\bimport\(|\bnew URL\()\s*["'](\.[^"']*)["']/g);
	return [...found].map(([, path]) => resolve(dirname(file), path)).filter((path) => /\.(tsx?|css)$/.test(path) && existsSync(path));
}

/** Every file of plugin `name`, its tests too, and all they import, however far. */
function reach(name) {
	const own = readdirSync(join(plugins, name), { recursive: true }).map((file) => join(plugins, name, file));
	const seen = new Set(own.filter((file) => /\.tsx?$/.test(file)));
	for (const file of seen) if (/\.tsx?$/.test(file)) for (const next of importsOf(file)) seen.add(next);
	return new Set([...seen].map((file) => relative(plugins, file)));
}

try {
	const head = git("rev-parse", "HEAD").trim();
	const roam = ["refs/heads/roam", "refs/remotes/origin/roam", "refs/remotes/upstream/roam"].find((ref) =>
		lines(git("for-each-ref", "--format=%(refname)", ref)).includes(ref),
	);
	if (roam === undefined) all("this checkout has no roam, neither its own nor origin's or upstream's");
	const bases = lines(git("merge-base", "--all", "HEAD", roam));
	if (bases.length !== 1) all("this checkout has no single point where it left roam");
	const changed = [
		...lines(git("diff", "--name-only", "--no-renames", "-z", bases[0])),
		...lines(git("ls-files", "--others", "--exclude-standard", "-z")),
	];
	if (bases[0] === head && changed.length === 0) all("nothing differs from roam, so there is no change to go by");

	const names = readdirSync(plugins).filter((name) => existsSync(join(plugins, name, "plugin.json")));
	const reaches = new Map(names.map((name) => [name, reach(name)]));
	const touched = [];
	for (const file of changed) {
		if (file === "LICENSE" || file.endsWith(".md") || /^(upstream|pictures|\.ultimate)\//.test(file)) continue;
		if (file.startsWith("scripts/") && !/^scripts\/(check\.sh|run-tests\.sh|core-tests\.mjs|time-limit\.mjs)$/.test(file)) continue;
		const [top, name, ...rest] = file.split("/");
		const own = [name, ...rest].join("/");
		// A file of `shared` stands for the plugins that reach it: each of them is touched, as if its own code changed.
		if (top === "plugins" && name === "shared" && /\.(tsx?|css)$/.test(file) && existsSync(join(root, file))) {
			touched.push(...names.filter((plugin) => reaches.get(plugin).has(own)).map((plugin) => `${plugin}/${own}`));
			continue;
		}
		// The packages, the tests' own parts, this script, a removed file of `shared`, and any other file.
		if (top !== "plugins" || rest.length === 0 || !names.includes(name)) all(`${file} changed`);
		touched.push(own);
	}
	if (touched.length === 0) answer("", "none, as no plugin's code changed");
	const picked = names.filter((name) => {
		const files = reaches.get(name);
		const uses = new Set([...files].map((file) => file.split("/")[0]));
		// Using one file of a plugin is using the plugin: what runs behind its contract counts too. Only its tests' files count one by one.
		return touched.some((file) => files.has(file) || uses.has(file.split("/")[0]) && !/^[^/]+\/test\//.test(file) || file.startsWith(`${name}/`));
	});
	// Most plugins have no core tests: those picked alone take no lock and start nothing.
	const tested = picked.filter((name) => readdirSync(join(plugins, name), { recursive: true }).some((file) => /^test\/[^/]+\.test\.ts$/.test(file)));
	if (tested.length === 0) answer("", `none, as ${picked.join(", ")} ${picked.length === 1 ? "has" : "have"} no core tests`);
	answer(`@(${tested.join("|")})`, `those of ${tested.join(", ")}`);
} catch (error) {
	all(`the change could not be worked out: ${error.message}`);
}
