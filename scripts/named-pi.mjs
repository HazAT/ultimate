// Which Pi a script works with has to be said: by `lab run`, which sets ROAM_DIR, or by whoever runs it. Without it the script stops here,
// before `owner.mjs` asks Pi Roam for a sign-in link, which would make a new Pi where there is none.
import { existsSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function namedPi() {
	const { ROAM_DIR, ROAM_PI, ROAM_ORIGIN } = process.env;
	if (ROAM_DIR || (ROAM_PI && ROAM_ORIGIN)) return useClient();
	const script = basename(process.argv[1]);
	console.error(`${script}: no Pi is named. \`scripts/lab run ${script} …\` takes your lab's; ROAM_PI (its name) and ROAM_ORIGIN (its address) name another.`);
	process.exit(2);
}

/**
 * The checkout of Pi Roam that the Pi runs from: `ROAM_SOURCE`, else the version the maintainer's Pi runs, else `~/Projects/pi`. As the
 * folder it is now, so that a lab keeps its version when that link moves to a newer one.
 */
export function roamSource() {
	const running = join(homedir(), "Projects/pi-ultimate");
	return realpathSync(process.env.ROAM_SOURCE ?? (existsSync(running) ? running : join(homedir(), "Projects/pi")));
}

/**
 * From here on `@earendil-works/…` is the source of the Pi a script talks to: a client of another version may speak another protocol, and Chord
 * refuses a contract that another copy of it declared, as `plugins/` with its own install would. So whoever needs either imports it only after this.
 */
export function useClient() {
	const parentURL = pathToFileURL(join(roamSource(), "apps/roam/src/bin.ts")).href;
	registerHooks({
		resolve(specifier, info, next) {
			if (!specifier.startsWith("@earendil-works/")) return next(specifier, info);
			const found = next(specifier, { ...info, parentURL, conditions: ["source", ...info.conditions] });
			// Under --preserve-symlinks it would be a file in node_modules, whose types Node doesn't strip.
			return { ...found, url: pathToFileURL(realpathSync(fileURLToPath(found.url))).href };
		},
	});
}
