// The place `busy`: a project of its own whose @ultimate has a long chat behind it, with large numbers, long names,
// helpers, news and failures (`busy-script.mjs`). Made when it is first asked for, since that takes under a minute.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { idOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import { RepositoryKind, status } from "../project.mjs";
import { scratchRepository } from "../scratch.mjs";
import { mainFeed, modelChoice, there } from "../session.mjs";
import { BRANCHES, CHATS, FILES, MODELS, OPUS, PROJECT, TURNS } from "./busy-script.mjs";
import { eventually, labEnv, labNamed, log, remember, WORKTREE } from "./labs.mjs";
import { as, setGuests } from "./people.mjs";
import { chatWith } from "./prints.mjs";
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

/** The names of `session`'s conversations whose run is busy; none: empty. */
const busyIn = async (ctx, session) =>
	(await until((await mainFeed(ctx, session)).agent.conversations, there, ctx)).rows.filter(({ run }) => run.kind === "busy").map(({ name }) => name);

/**
 * Waits until `works()`, the names of what is at work, has answered none for 3 s: news comes a little later. Over
 * `timeout` ms the error names what last worked.
 */
async function settle(what, works, timeout) {
	let since = Date.now();
	let last;
	await eventually(what, async () => {
		const now = await works();
		if (now.length > 0) [since, last] = [Date.now(), now];
		return Date.now() - since > 3000;
	}, timeout).catch((error) => {
		throw new Error(last === undefined ? error.message : `${error.message}; still at work: ${last.join(", ")}`);
	});
}

/** Waits until nothing in `session` (an id) has worked for 3 s, at most `timeout` ms (`lab wait <session>`). */
export const restOf = (session, timeout) => settle(`session ${session} to rest`, () => as("Owner", (ctx) => busyIn(ctx, session)), timeout);

/** Waits until every branch in `ends` has come to its end and nobody in the chat has worked for 3 s. */
const rest = ({ project, ultimate }, ends) =>
	settle("the busy chat to rest", () =>
		as("Owner", async (ctx) => {
			const { branches } = await status(ctx, project);
			const at = (title) => branches.find((branch) => branch.title === title);
			for (const [title, end] of Object.entries(ends)) {
				const branch = at(title);
				const works = Boolean(branch?.session) && (await busyIn(ctx, branch.session)).length > 0;
				const ended = end === "asks" || end === "rests" ? Boolean(branch?.session) && !works : end === "works" ? works : end === "stopped" ? Boolean(branch?.stopped) : branch?.state === end;
				if (!ended) return [`the branch ${title}`];
			}
			return busyIn(ctx, ultimate);
		}), 180_000);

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
				["--disable-warning=ExperimentalWarning", join(WORKTREE, "scripts/ultimate-project"), "--name", PROJECT, "--folder", folder, "--check", "node check.mjs", "--background", "node links.mjs", "--minutes", "600", "--model", `scripted/${OPUS}`],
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
		// The first keeps working, so it is not waited for.
		for (const [at, [id, text]] of CHATS.entries()) await ask(lab, await chatWith(made.project, id), text, { seconds: at === 0 ? 3 : 120 });
		const lander = await as("Owner", async (ctx) => {
			const [row] = (await until((await ctx.get(ThingsList, { workspace: made.project, kind: RepositoryKind.name, from: "" })).list, there, ctx)).rows;
			return `/at/w/${made.project}/t/${idOf(RepositoryKind, row)}`;
		});
		remember(lab, { places: { ...lab.places, busy: `/at/w/${made.ultimate}`, lander }, sessions: { ...lab.sessions, busy: made.ultimate }, busy: made.project });
	} finally {
		if (!lab.guestsOff) await setGuests(lab.project, lab.people, true);
	}
}
