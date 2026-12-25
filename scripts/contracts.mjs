// Contracts of plugins that aren't part of Pi Roam's packed client: ours in `plugins/`, and Pi Roam's own source.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// They must use the client the scripts use: `plugins/` has an install of its own, and Chord refuses a contract another
// copy of it declared.
registerHooks({
	resolve: (specifier, info, next) =>
		next(specifier, specifier.startsWith("@earendil-works/") ? { ...info, parentURL: import.meta.url } : info),
});

/** The contract of our plugin `name`; `undefined` where this checkout has no such plugin. */
export async function ourContract(name) {
	const file = fileURLToPath(new URL(`../plugins/${name}/contract.ts`, import.meta.url));
	return existsSync(file) ? import(pathToFileURL(file).href) : undefined;
}

/** A file of Pi Roam's source, for what it doesn't export: `plugins/ssh/own.ts`. */
export const roamSource = (file) =>
	import(pathToFileURL(join(process.env.ROAM_SOURCE ?? join(homedir(), "Projects/pi"), "apps/roam", file)).href);
