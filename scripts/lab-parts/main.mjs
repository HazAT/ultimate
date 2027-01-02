// lab: the commands. Answers go to stdout as JSON (`check`: a table), progress to stderr. Exit code: 0 good, 1 what was
// tried failed or reported errors, 2 the command itself could not run.
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { endOf, failingPlugins, labEnv, labNamed, labs, log, makeLab, PLUGINS, remember, roam, startLab, stopLab, sweep, useLab, WORKTREE } from "./labs.mjs";
import { useClient } from "../named-pi.mjs";

const HELP = `lab <command>, JSON on stdout. A command takes this worktree's newest lab, or the one named by --lab <id> or $LAB.

  up [--hours 2] [--fresh] [--real]
                                a throwaway Pi of this worktree's plugins, with people, a project and a scripted model;
                                --fresh: as right after the install, without people, project and model;
                                --real: OpenAI's models too, through the Codex CLI's sign-in, and Radius's through a key:
                                functions answered by Haiku and Jev as on a real Pi (README.md, "A real model")
  look [place] [options]        opens a page as people see it: pictures, errors, steps (\`lab help look\`)
  check [flow…]                 the main flows, as a table; exit 1 when one fails
  fuzz [--as Owner,Participant,Viewer] [--minutes 3] [--rounds 1] [--out <folder>]
                                Bombadil walks the pages at random as each person, each run on a fresh lab of its own, and
                                holds them to fuzz-spec.js; exit 1 when it found something (README.md, "Fuzz")
  preview [place] [--title <words>] [--hours 24]
                                an address for the owner's own devices to try the lab; prints its link (README.md, "Preview")
  apply                         loads an edit of plugins/ into the lab's Pi
  down [id…]                    ends this worktree's labs (or those named) and all they left
  list                          every lab on this machine
  prompt <session> <text>       sends as the owner, waits, prints the answer and the tool calls (session: chat, new, busy, prints, an id)
  fault <name> [session]        kill-server, start-server (returns once it answers, its plugins loaded), kill-worker <session>
  wait [session] [--timeout 10m]
                                returns once the server answers and its plugins are loaded; with a session (chat, busy, an
                                id), once nothing there has worked for 3 s. Over the timeout exit 1, naming what still works
  machine [container|remote]    adds an SSH machine to the project; prints its name and folder
  guests off|on                 takes the guests' roles away (branches started then land without the owner's yes), or gives them back
  log [server|model]            the server's log, or what the model was asked
  run <script> [arguments]      a script of scripts/ against the lab's Pi (choose it with $LAB), e.g. run roam-e2e --model scripted/scripted --prompt hi
  help [look|model]             this, the options and steps of look, or what the scripted model answers to`;

/** The cheap real model to name in `lab run roam-e2e --model` once a lab has `--real`. */
const REAL_MODEL = "OpenAI Codex/gpt-6.2-sol";
/** The Radius API key a lab with `--real` reads for Radius's models: Haiku for its functions, Jev for those that classify. */
const RADIUS_KEY = join(homedir(), ".config/ultimate-roam/radius-lab-key");
const [command = "help", ...rest] = process.argv.slice(2);
const print = (value) => console.log(JSON.stringify(value, null, 2));
const parse = (options = {}) => parseArgs({ args: rest, allowPositionals: true, options: { lab: { type: "string" }, ...options } });
/** The lab a command means, with the scripts' client pointed at it. */
const use = (id) => {
	const lab = labNamed(id);
	useLab(lab);
	return lab;
};
const shown = (lab) => ({
	id: lab.id,
	origin: `http://127.0.0.1:${lab.port}`,
	folder: lab.dir,
	places: lab.places,
	people: lab.people && ["Owner", ...Object.keys(lab.people)],
	...(lab.preview && { preview: lab.preview.url }),
	endsAt: endOf(lab),
});

const COMMANDS = {
	async up() {
		const { values } = parse({ hours: { type: "string", default: "2" }, fresh: { type: "boolean", default: false }, real: { type: "boolean", default: false } });
		const hours = Number(values.hours);
		if (!(hours > 0 && hours <= 12)) throw new Error("--hours takes more than 0, at most 12");
		if (values.real && values.fresh) throw new Error("--real needs the lab's models: leave out --fresh");
		const real = values.real
			? { codexAuth: join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "auth.json"), radiusKey: RADIUS_KEY }
			: undefined;
		// Refused here rather than at the first request, where the provider names no reason.
		if (real) {
			const { codexToken, radiusKey } = await import("./sign-ins.mjs");
			codexToken(real.codexAuth);
			radiusKey(real.radiusKey);
		}
		const from = Date.now();
		const lab = makeLab(hours, values.fresh, real);
		for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
			process.once(signal, () => {
				stopLab(lab);
				process.exit(2);
			});
		try {
			await startLab(lab);
			roam(lab, "plugin", "install", PLUGINS, "--yes");
			useLab(lab);
			const people = await import("./people.mjs");
			const browser = await people.launch();
			try {
				await people.signInOwner(browser);
				if (values.fresh) remember(lab, { places: { home: "/" }, sessions: {}, people: {} });
				else {
					const { makeWorld, realFunctions } = await import("./world.mjs");
					const world = await makeWorld(lab);
					remember(lab, { ...world, people: await people.joinAll(world.project, browser) });
					if (real) remember(lab, { functions: await realFunctions(real.radiusKey) });
				}
			} finally {
				await browser.close();
			}
		} catch (error) {
			stopLab(lab);
			throw error;
		}
		const failing = failingPlugins(lab);
		print({ ...shown(lab), ...(real && { real: REAL_MODEL, functions: lab.functions }), ...(failing && { failing }), seconds: Math.round((Date.now() - from) / 1000) });
		return failing === undefined ? 0 : 1;
	},
	async list() {
		print(labs().map((lab) => ({ ...(lab.startedAt && lab.port ? shown(lab) : { id: lab.id, folder: lab.dir }), worktree: lab.worktree, running: lab.running })));
	},
	async down() {
		const { values, positionals } = parse();
		const all = labs();
		const one = values.lab ?? process.env.LAB;
		const ids = positionals.length > 0 ? positionals : one ? [one] : undefined;
		for (const id of ids ?? []) if (!all.some((lab) => lab.id === id)) throw new Error(`no lab ${id}`);
		const ending = all.filter((lab) => (ids ? ids.includes(lab.id) : lab.worktree === WORKTREE));
		for (const lab of ending) stopLab(lab);
		sweep();
		print({ ended: ending.map(({ id }) => id) });
	},
	async apply() {
		const lab = labNamed(parse().values.lab);
		console.log(roam(lab, "apply"));
		return failingPlugins(lab) === undefined ? 0 : 1;
	},
	async look() {
		const { values, positionals } = parse(LOOK);
		const lab = use(values.lab);
		const { look } = await import("./look.mjs");
		await (await import("./turns.mjs")).browserTurn();
		const answer = await look(lab, { place: positionals[0] ?? "home", ...values });
		print(answer);
		return answer.ok ? 0 : 1;
	},
	async preview() {
		const { values, positionals } = parse({ hours: { type: "string", default: "24" }, title: { type: "string" } });
		const lab = use(values.lab);
		const { addressOf } = await import("./scene.mjs");
		const { preview } = await import("./preview.mjs");
		print(await preview(lab, { path: await addressOf(lab, positionals[0] ?? "home"), title: values.title, hours: Number(values.hours) }));
	},
	async check() {
		const { values, positionals } = parse();
		const lab = use(values.lab);
		const { check } = await import("./check.mjs");
		await (await import("./turns.mjs")).browserTurn();
		return (await check(lab, positionals)) ? 0 : 1;
	},
	async fuzz() {
		const { values } = parse({ as: { type: "string", default: "Owner,Participant,Viewer" }, minutes: { type: "string", default: "3" }, rounds: { type: "string", default: "1" }, out: { type: "string" } });
		useClient();
		const { fuzz } = await import("./fuzz.mjs");
		const found = await fuzz({ people: values.as, minutes: Number(values.minutes), rounds: Number(values.rounds), out: values.out });
		print(found);
		return found.ok ? 0 : 1;
	},
	async prompt() {
		const { values, positionals } = parse({ timeout: { type: "string", default: "120" } });
		const [session, ...words] = positionals;
		const lab = use(values.lab);
		const { ask } = await import("./world.mjs");
		await (await import("./scene.mjs")).makePlace(lab, session);
		const answer = await ask(lab, session, words.join(" "), { seconds: Number(values.timeout) });
		print(answer);
		return answer.run.kind === "idle" ? 0 : 1;
	},
	async fault() {
		const { values, positionals } = parse();
		const { fault } = await import("./faults.mjs");
		print(await fault(labNamed(values.lab), ...positionals));
	},
	async wait() {
		const { values, positionals } = parse({ timeout: { type: "string", default: "10m" } });
		const [, amount, unit] = /^(\d+)(s|m|h)$/.exec(values.timeout) ?? [];
		const timeout = Number(amount) * { s: 1000, m: 60_000, h: 3_600_000 }[unit];
		if (!(timeout >= 5000)) throw new Error("--timeout takes 5s or more, as 30s, 10m, 1h");
		const lab = use(values.lab);
		const from = Date.now();
		const { serving } = await import("./faults.mjs");
		const { restOf } = await import("./busy.mjs");
		try {
			await serving(lab, timeout);
			if (positionals[0] !== undefined) await restOf(lab.sessions[positionals[0]] ?? positionals[0], timeout - (Date.now() - from));
		} catch (error) {
			log(error.message);
			return 1;
		}
		print({ seconds: Math.round((Date.now() - from) / 1000) });
	},
	async machine() {
		const { values, positionals } = parse();
		const where = positionals[0] ?? "container";
		if (!["container", "remote"].includes(where)) throw new Error("machine takes container or remote");
		const lab = use(values.lab);
		const { addMachine } = await import("./machine.mjs");
		print(await addMachine(lab, where));
	},
	async guests() {
		const { values, positionals } = parse();
		if (!["on", "off"].includes(positionals[0])) throw new Error("guests takes on or off");
		const lab = use(values.lab);
		const { setGuests } = await import("./people.mjs");
		await setGuests(lab.project, lab.people, positionals[0] === "on");
		remember(lab, { guestsOff: positionals[0] === "off" });
		print({ guests: positionals[0] });
	},
	async log() {
		const { values, positionals } = parse();
		spawnSync("tail", ["-n", "200", join(labNamed(values.lab).dir, `${positionals[0] ?? "server"}.log`)], { stdio: "inherit" });
	},
	async run() {
		const lab = labNamed();
		const [script, ...args] = rest;
		const { status } = spawnSync(join(WORKTREE, "scripts", script), args, { stdio: "inherit", env: { ...process.env, ...labEnv(lab) } });
		return status ?? 2;
	},
	async help() {
		if (rest[0] === "look") {
			useClient();
			const { STEPS } = await import("./scene.mjs");
			console.log(LOOK_HELP + Object.values(STEPS).map(({ about }) => `  ${about}`).join("\n"));
		} else if (rest[0] === "model") {
			const { SCRIPTS } = await import("./model.mjs");
			console.log(`A message that contains one of these words picks the script; anything else gets a greeting.\n\n${SCRIPTS.filter(({ name }) => name).map(({ name, about }) => `  ${name}\n      ${about}`).join("\n")}`);
		} else console.log(HELP);
	},
};

const LOOK = {
	as: { type: "string", default: "Owner" },
	size: { type: "string", default: "desktop,phone" },
	theme: { type: "string", default: "light,dark" },
	lang: { type: "string", default: "en-US" },
	first: { type: "string", multiple: true, default: [] },
	step: { type: "string", multiple: true, default: [] },
	expect: { type: "string", multiple: true, default: [] },
	video: { type: "boolean", default: false },
	out: { type: "string" },
};
const LOOK_HELP = `lab look [place] [options]: opens the place, runs the steps, takes a picture of every variant once the page is quiet.
It is the same Pi that the link of \`lab preview\` opens: a picture of a place is what a visitor of the preview sees there.
Look at "sheet" first: one picture of all of them. At most three \`look\` and \`check\` run at once on a machine; a fourth waits and says so.

  place              home, project, chat, ultimate, new (a new session), busy, prints, or a path; default home
                     busy: a long chat as in real use, with long names, large numbers, helpers, news and failures, and every kind
                     of sidebar row. Show what people will see there. Without steps its lander's page is pictured too.
                     It also counts what one element coming into the chat styles anew ("restyle"), and fails over 400:
                     a \`:has()\` where AGENTS.md ("How it looks") warns of it. The first look at it makes it, in under a minute
                     prints: a project with specialists, their chats, and a tool one of them had built
  --as Owner,Viewer  who looks: Owner, Editor, Participant, Viewer
  --size desktop,phone   --theme light,dark      all by default. phone is 360x614, as a real one between the browser's bars;
                     also any <width>x<height> such as 320x568 or 412x700: narrower than 768 it is a phone, with touch
  --lang de-DE       the browser's language, for words, numbers, prices and dates; default en-US
  --step '<step>'    may be repeated; runs in every variant, so a step that sends something sends it in each;
                     what \`measure\` reads is in "measured"
  --step 'Viewer: <step>'   with a name: everyone in --as has the page open at once, and that person does it
  --first '<step>'   runs once before, on a desktop as the first person: to send a prompt and then look at it
  --expect '<words>' an error with these words is expected; any other makes the exit code 1
  --video            a WebM of each variant        --out <folder>   default: a new folder in the lab's shots/

Steps:
`;

try {
	if (!Object.hasOwn(COMMANDS, command)) throw new Error(`no command ${command}\n\n${HELP}`);
	process.exit((await COMMANDS[command]()) ?? 0);
} catch (error) {
	log(error.message);
	process.exit(2);
}
