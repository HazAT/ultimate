// A world with another machine, for the tests of branches there: `open` makes it, and each test file closes `w`.
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { CLONES } from "../elsewhere.ts";
import { git, World } from "./world.ts";

export const REAL_GIT = "/usr/bin/git";
export let w: World;
export let home: string;
export let machine: string;
export const main = () => git(w.source, "rev-parse", "main");
export const refs = () => git(w.source, "for-each-ref", "--format=%(refname)").split("\n");
export const clones = () => join(home, CLONES.slice(2), w.repository);

export async function open(
	checks: string[],
	{ setup = [], edit }: { setup?: string[]; edit?: (copy: string) => void } = {},
): Promise<void> {
	w = new World();
	home = join(w.base, "home");
	machine = await w.openWithBox(checks, { setup }, edit);
}
/** Gives the plugin's constants in `file` other values, in the copy a server loads: nobody waits for the real ones. */
export const waits = (file: string, values: Record<string, string>) => (copy: string) => {
	const path = join(copy, "branches", file);
	let source = readFileSync(path, "utf8");
	for (const [line, short] of Object.entries(values)) {
		assert.ok(source.includes(line), line);
		source = source.replace(line, short);
	}
	writeFileSync(path, source);
};
/** Starts a branch on the box; its session and its clone. */
export async function started(title = "Change it", on = "Box"): Promise<{ session: SessionId; clone: string }> {
	const { session, worktree } = await w.started(title, title, undefined, on);
	assert.ok(worktree.startsWith(`${CLONES}/`), worktree);
	return { session, clone: join(home, worktree.slice(2)) };
}
const daemon = () => Number(readFileSync(join(home, "daemon.pid"), "utf8"));
export const cut = () => process.kill(daemon(), "SIGKILL");
/**
 * Cuts the connection and waits until the server knows, so that its next call connects anew: before, one still goes out on the
 * old connection and is lost. The daemon is this process's child: its id goes as Node takes its exit, which tells the connection.
 */
export async function cutAndNoticed(): Promise<void> {
	const pid = daemon();
	cut();
	while (existsSync(`/proc/${pid}`)) await new Promise((resolve) => setTimeout(resolve, 5));
}
/** Has the machine's `git <word>` wait until `rm hold`; `at` is there once it does. */
export function holdGit(word: string): void {
	const wait = `case " $* " in *" ${word} "*) while [ -e "${home}/hold" ]; do : >"${home}/at"; sleep 0.05; done ;; esac`;
	writeFileSync(join(home, "hold"), "");
	writeFileSync(join(home, "bin/git"), `#!/bin/sh\n${wait}\nexec ${REAL_GIT} "$@"\n`);
	chmodSync(join(home, "bin/git"), 0o755);
}
