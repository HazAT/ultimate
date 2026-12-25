// The place `busy`: a project of its own whose @ultimate has a long chat behind it, with large numbers, long names,
// helpers, news and failures (`busy-script.mjs`). Made when it is first asked for, since that takes about a minute.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { until, withTicks } from "@earendil-works/pi-roam/v1";
import { status } from "../project.mjs";
import { scratchRepository } from "../scratch.mjs";
import { mainFeed, modelChoice, there } from "../session.mjs";
import { BRANCHES, FILES, MODELS, OPUS, PROJECT, TURNS } from "./busy-script.mjs";
import { eventually, labEnv, labNamed, log, remember, WORKTREE } from "./labs.mjs";
import { as, setGuests } from "./people.mjs";
import { turn } from "./turns.mjs";
import { ask } from "./world.mjs";

/** pi's own file of providers, which the Pi reads again when it changes. */
function addModels(lab) {
	const file = join(lab.dir, "pi/models.json");
	const { providers } = JSON.parse(readFileSync(file, "utf8"));
	// Not as a provider of its own: of two at an address of their own the page can't tell whose model an amount belongs to, and shows its id.
	providers.scripted.models.push(...MODELS.filter(({ id }) => !providers.scripted.models.some((model) => model.id === id)));
	writeFileSync(file, JSON.stringify({ providers }), { mode: 0o600 });
}

const busyIn = async (ctx, session) =>
	(await until((await mainFeed(ctx, session)).agent.conversations, there, ctx)).rows.some(({ run }) => run.kind === "busy");

/** Waits until every branch in `ends` has come to its end and nobody in the chat has worked for 3 s: news comes a little later. */
async function rest({ project, ultimate }, ends) {
	let since = Date.now();
	await eventually("the busy chat to rest", async () => {
		const works = await as("Owner", async (ctx) => {
			const { branches } = await status(ctx, project);
			const at = (title) => branches.find((branch) => branch.title === title);
			for (const [title, end] of Object.entries(ends)) {
				const branch = at(title);
				if (end === "asks" ? !branch?.session || (await busyIn(ctx, branch.session)) : end === "stopped" ? !branch?.stopped : branch?.state !== end) return true;
			}
			return busyIn(ctx, ultimate);
		});
		if (works) since = Date.now();
		return Date.now() - since > 3000;
	}, 180_000);
}

/** Sees to it that `lab` has the place `busy`. */
export async function withBusy(lab) {
	const known = () => {
		const { places, sessions, busy, guestsOff } = labNamed(lab.id);
		return Object.assign(lab, { places, sessions, busy, guestsOff }).busy !== undefined;
	};
	if (known()) return;
	// Two that ask at once: the second one waits, and finds it made.
	const { end } = await turn(`busy-${lab.id}`, 1, "somebody else is making the place `busy`: waiting for it");
	try {
		if (!known()) await make(lab);
	} finally {
		end();
	}
}

async function make(lab) {
	const folder = join(lab.dir, "work/billing");
	if (existsSync(folder)) throw new Error("making the place `busy` was cut off here before: `lab down`, then `lab up`");
	log("making the place `busy`, once per lab: about a minute");
	addModels(lab);
	const git = scratchRepository(folder);
	for (const [file, text] of Object.entries(FILES)) {
		mkdirSync(dirname(join(folder, file)), { recursive: true });
		writeFileSync(join(folder, file), text);
	}
	git("add", "-A");
	git("commit", "-qm", "Recalculate totals with reverse charge");
	// While a guest has a role anywhere in the Pi, a branch lands only with an owner's yes.
	if (!lab.guestsOff) await setGuests(lab.project, lab.people, false);
	try {
		const made = JSON.parse(
			execFileSync(
				process.execPath,
				["--disable-warning=ExperimentalWarning", join(WORKTREE, "scripts/ultimate-project"), "--name", PROJECT, "--folder", folder, "--check", "node check.mjs", "--model", `scripted/${OPUS}`],
				{ env: { ...process.env, ...labEnv(lab) }, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
			),
		);
		for (const { model, say } of TURNS) {
			await as("Owner", async (ctx) => {
				const { agent, main } = await mainFeed(ctx, made.ultimate);
				await withTicks(agent, "configure").setModel({ conversation: main, model: await modelChoice(ctx, made.ultimate, `scripted/${model}`, "high") }, ctx);
			});
			await ask(lab, made.ultimate, say);
			await rest(made, say === TURNS[3].say ? BRANCHES : {});
		}
		remember(lab, { places: { ...lab.places, busy: `/at/w/${made.ultimate}` }, sessions: { ...lab.sessions, busy: made.ultimate }, busy: made.project });
	} finally {
		if (!lab.guestsOff) await setGuests(lab.project, lab.people, true);
	}
}
