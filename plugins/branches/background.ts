// The background checks: run on the target's tip in a worktree of their own, with less of the processor than a landing,
// and each command's whole output in a log of its own. Nothing here moves the target: a failure is only told.
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { epochNow } from "@earendil-works/pi-roam/v1";
import * as shared from "../shared/command.ts";
import { git, tipOf } from "../shared/git.ts";
import { makeScratch } from "../shared/scratch.ts";
import { endLeftover } from "./command.ts";
import type { Check, Step } from "./contract.ts";
import { prepare, removeTried } from "./landing.ts";

/** A background command's share of the processor and the disk, beside the 100 a landing's has (systemd's weights). */
const WEIGHT = 10;

/** How often a running check is looked at for its silence, in ms. */
const LOOK = 15_000;

/** What a run needs of its repository. */
export type Asked = {
	readonly run: string;
	readonly folder: string;
	readonly root: string;
	readonly target: string;
	readonly setup: readonly string[];
	readonly checks: readonly Check[];
	/** Minutes without output before `quiet` is told. */
	readonly quiet: number;
	/** The runs whose logs stay; the others' go. */
	readonly kept: readonly string[];
};

export type Progress = {
	readonly commit: string;
	readonly steps: readonly Step[];
	readonly outputs: readonly { readonly step: number; readonly text: string }[];
	readonly logs: readonly string[];
};

export type Hooks = {
	/** What it did so far. */
	readonly progress: (now: Progress) => Promise<void>;
	/** Check `command` printed nothing for `minutes`; told once a check. It never throws. */
	readonly quiet: (command: string, minutes: number) => Promise<void>;
};

export type Checked = Progress & ({ readonly ok: true } | { readonly ok: false; readonly reason: string });

/** The worktree background runs use. */
export const backgroundIn = (root: string) => join(root, "background");
const logsIn = (root: string) => join(root, "background-logs");

/**
 * Runs `asked`'s checks on the target's tip, one after the other. A failed check doesn't stop the others, so that one shaky
 * check hides none below it; only a failed setup, or a check that moved the worktree to another commit, ends the run.
 */
export async function runBackground(asked: Asked, hooks: Hooks, signal: AbortSignal): Promise<Checked> {
	const { run, folder, root, target, setup, checks, quiet } = asked;
	const worktree = backgroundIn(root);
	const pidFile = join(root, "background.pid");
	const logs = logsIn(root);
	await endLeftover(pidFile);
	await mkdir(logs, { recursive: true, mode: 0o700 });
	for (const name of await readdir(logs))
		if (!asked.kept.some((kept) => name.startsWith(`${kept}-`))) await rm(join(logs, name), { force: true });
	const steps: Step[] = [
		{ kind: "prepare", command: "", state: "running", at: epochNow(), took: 0 },
		...checks.map(
			({ command }): Step => ({ kind: "check", command, state: "waiting", at: 0 as Step["at"], took: 0 }),
		),
	];
	const outputs: { step: number; text: string }[] = [];
	const files: string[] = [];
	const commit = await tipOf(folder, target, signal);
	const now = (): Progress => ({ commit, steps: [...steps], outputs: [...outputs], logs: [...files] });
	const begin = (at: number) => {
		steps[at] = { ...steps[at]!, state: "running", at: epochNow() };
	};
	const end = (at: number, ok: boolean, output: string) => {
		const step = steps[at]!;
		steps[at] = { ...step, state: ok ? "passed" : "failed", took: Math.max(0, epochNow() - step.at) };
		if (output !== "") outputs.push({ step: at, text: output });
	};
	await hooks.progress(now());
	let setting = 0;
	const unprepared = await prepare({ folder, setup }, worktree, commit, pidFile, signal, async (command) => {
		setting++;
		const at = setting;
		steps.splice(at, 0, { kind: "setup", command, state: "running", at: epochNow(), took: 0 });
		await hooks.progress(now());
		return async (output) => end(at, true, output);
	});
	// A setup that failed was marked passed above: its outcome comes only here.
	if (unprepared !== undefined) {
		if (setting > 0) steps[setting] = { ...steps[setting]!, state: "failed" };
		else end(0, false, unprepared.output);
		return { ...now(), ok: false, reason: unprepared.reason };
	}
	end(0, true, "");
	const failed: string[] = [];
	for (const [index, { command, minutes }] of checks.entries()) {
		const at = setting + 1 + index;
		begin(at);
		const log = join(logs, `${run}-${at}.log`);
		files.push(log);
		await hooks.progress(now());
		let heard = Date.now();
		let told = false;
		const looks = setInterval(() => {
			if (told || Date.now() - heard < quiet * 60_000) return;
			told = true;
			void hooks.quiet(command, quiet);
		}, LOOK);
		looks.unref();
		try {
			const ran = await shared.runCommand(command, {
				cwd: worktree,
				pidFile,
				signal,
				limits: { total: minutes * 60_000 },
				tmp: makeScratch(worktree),
				weight: WEIGHT,
				log,
				onOutput: () => {
					heard = Date.now();
				},
			});
			end(at, ran.ok, ran.output);
			if (!ran.ok) failed.push(`${command} (${ran.reason})`);
		} finally {
			clearInterval(looks);
		}
		const head = await git(worktree, ["rev-parse", "HEAD"], signal);
		if (head !== commit) {
			steps[at] = { ...steps[at]!, state: "failed" };
			return {
				...now(),
				ok: false,
				reason: [...failed, `${command} moved the worktree to another commit`].join("; "),
			};
		}
	}
	return failed.length === 0 ? { ...now(), ok: true } : { ...now(), ok: false, reason: failed.join("; ") };
}

/** Removes the background worktree of a repository that goes. */
export const removeBackground = (folder: string, root: string) => removeTried(folder, backgroundIn(root));
