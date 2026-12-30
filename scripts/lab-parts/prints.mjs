// The place `prints`: a project with specialists, their chats, and a tool one of them asked for (`prints-script.mjs`). Made when it
// is first asked for.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { until, withTicks } from "@earendil-works/pi-roam/v1";
import { ourContract } from "../contracts.mjs";
import { status, thingOf } from "../project.mjs";
import { scratchRepository } from "../scratch.mjs";
import { eventually, labEnv, labNamed, log, remember, WORKTREE } from "./labs.mjs";
import { as, setGuests } from "./people.mjs";
import { BRANCHES, CHATS, FILES, PROJECT } from "./prints-script.mjs";
import { turn } from "./turns.mjs";
import { ask } from "./world.mjs";

/** Sees to it that `lab` has the place `prints`. */
export async function withPrints(lab) {
	const known = () => Object.assign(lab, { places: labNamed(lab.id).places }).places.prints !== undefined;
	if (known()) return;
	const { end } = await turn(`prints-${lab.id}`, 1, "somebody else is making the place `prints`: waiting for it");
	try {
		if (!known()) await make(lab);
	} finally {
		end();
	}
}

async function make(lab) {
	const folder = join(lab.dir, "work/prints");
	if (existsSync(folder)) throw new Error("making the place `prints` was cut off here before: `lab down`, then `lab up`");
	log("making the place `prints`, once per lab: about half a minute");
	const git = scratchRepository(folder);
	for (const [file, text] of Object.entries(FILES)) {
		mkdirSync(dirname(join(folder, file)), { recursive: true });
		writeFileSync(join(folder, file), text);
	}
	git("add", "-A");
	git("commit", "-qm", "A tool that measures parts, and who uses it");
	if (!lab.guestsOff) await setGuests(lab.project, lab.people, false);
	try {
		const { project } = JSON.parse(
			execFileSync(
				process.execPath,
				["--disable-warning=ExperimentalWarning", join(WORKTREE, "scripts/ultimate-project"), "--name", PROJECT, "--folder", folder, "--check", "node check.mjs", "--model", "scripted/scripted"],
				{ env: { ...process.env, ...labEnv(lab) }, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
			),
		);
		let shown;
		for (const [id, ...said] of CHATS) {
			shown = await chatWith(project, id);
			for (const text of said) await ask(lab, shown, text);
		}
		await eventually("what the specialist asked for", () =>
			as("Owner", async (ctx) => {
				const { branches } = await status(ctx, project);
				return Object.entries(BRANCHES).every(([title, end]) => branches.find((branch) => branch.title === title)?.state === end);
			}), 120_000);
		remember(lab, { places: { ...lab.places, prints: `/at/w/${shown}` }, sessions: { ...lab.sessions, prints: shown } });
	} finally {
		if (!lab.guestsOff) await setGuests(lab.project, lab.people, true);
	}
}

/** A new chat with specialist `id` of `project`, once its file was read. */
export async function chatWith(project, id) {
	const { SpecialistsKind } = await ourContract("specialists");
	await eventually("the specialists' files to be read", () => as("Owner", async (ctx) => (await thingOf(ctx, project, SpecialistsKind)) !== undefined));
	return as("Owner", async (ctx) => {
		const held = await thingOf(ctx, project, SpecialistsKind);
		await until(withTicks(held, "read").specialists, (all) => all.some((each) => each.id === id && each.is !== null), ctx);
		return (await withTicks(held, "use").start({ id, called: "New chat" }, ctx)).session;
	});
}
