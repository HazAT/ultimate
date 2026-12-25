// Contracts that Pi Roam doesn't export: those of our plugins in `plugins/`, and of its own source. Imported after `useClient` (named-pi.mjs).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { roamSource } from "./named-pi.mjs";

/** The contract of our plugin `name`; `undefined` where this checkout has no such plugin. */
export async function ourContract(name) {
	const file = fileURLToPath(new URL(`../plugins/${name}/contract.ts`, import.meta.url));
	return existsSync(file) ? import(pathToFileURL(file).href) : undefined;
}

/** A file of Pi Roam's source, for what it doesn't export: `plugins/ssh/own.ts`. */
export const roamFile = (file) => import(pathToFileURL(join(roamSource(), "apps/roam", file)).href);
