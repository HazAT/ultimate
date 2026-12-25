// This repository as a test server loads it: a copy whose `node_modules` has only what our plugins depend on, as Pi Roam
// builds no plugin with a package from elsewhere. Loaded in place, a plugin importing a built-in's contract fails to
// build, because the Pi Roam that runs the tests is installed inside the repository (Chord's `#place`,
// `packages/chord/src/node/plugins/build.ts`: the repository's `node_modules` is judged before the API's own files). A Pi
// installed elsewhere loads the folder as it is.
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = fileURLToPath(new URL("..", import.meta.url));

/**
 * The copy's folder, for `testServer`'s and `openPage`'s `plugins`, and its removal. Without `ultimate.setup` unless asked
 * for: by itself it makes what the other plugins' tests make by hand.
 */
export async function repositoryCopy({
	setup = false,
} = {}): Promise<{ readonly dir: string; remove(): Promise<void> }> {
	const root = await realpath(await mkdtemp(join(tmpdir(), "ultimate-roam-plugins-")));
	const dir = join(root, "plugins");
	await cp(REPOSITORY, dir, { recursive: true, filter: (path) => basename(path) !== "node_modules" });
	const manifest = JSON.parse(await readFile(join(REPOSITORY, "package.json"), "utf8"));
	const { dependencies = {}, chord } = manifest;
	if (!setup) {
		chord.plugins = chord.plugins.filter((name: string) => name !== "setup");
		await writeFile(join(dir, "package.json"), JSON.stringify(manifest));
	}
	for (const name of Object.keys(dependencies))
		await cp(join(REPOSITORY, "node_modules", name), join(dir, "node_modules", name), { recursive: true });
	return { dir, remove: () => rm(root, { recursive: true, force: true }) };
}
