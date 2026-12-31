// What a lab's Pi has to try things on: a project with a git repository, its checks, @ultimate, and sessions.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { DefaultApp, idOf, ThingsList, until, Workspace, withAbortSignal, withTicks } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ourContract } from "../contracts.mjs";
import { scratchRepository } from "../scratch.mjs";
import { mainFeed, prompt, summarize, withDeadline } from "../session.mjs";
import { labEnv, WORKTREE } from "./labs.mjs";
import { as } from "./people.mjs";

/** Makes the project `greeter`; its id and the sessions and places to open. */
export async function makeWorld(lab) {
	const folder = join(lab.dir, "work/greeter");
	scratchRepository(folder);
	const made = JSON.parse(
		execFileSync(
			process.execPath,
			["--disable-warning=ExperimentalWarning", join(WORKTREE, "scripts/ultimate-project"), "--name", "greeter", "--folder", folder, "--check", "node check.mjs", "--model", "scripted/scripted"],
			{ env: { ...process.env, ...labEnv(lab) }, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
		),
	);
	const project = made.project;
	const chat = await newSession({ project }, "Chat");
	// `/` opens @ultimate (Preferences, Start app).
	await as("Owner", async (ctx) => withTicks(await ctx.get(DefaultApp, {}), "set").setApp({ app: "ultimate.shell.start" }, ctx));
	const at = (workspace) => `/at/w/${workspace}`;
	return {
		folder,
		project,
		sessions: { chat, ...(made.ultimate && { ultimate: made.ultimate }) },
		places: { home: "/", project: at(project), chat: at(chat), ...(made.ultimate && { ultimate: at(made.ultimate) }) },
	};
}

/** What answers the functions of a lab with `--real`: Radius's, as on a Pi signed in to Radius once its setup and owner chose. */
const FUNCTIONS = { model: "claude-haiku-5-5", classifier: "jev" };

/**
 * Adds Radius as a model provider of the whole Pi, signed in with the key in `radiusKey` as an owner does on the page,
 * and sets the functions to Radius's `FUNCTIONS`; what it set, as `lab up` prints it. The key goes into the lab's
 * Secrets, which `lab down` removes with the lab: a key in models.json would make its provider one that functions can't
 * use.
 */
export const realFunctions = (radiusKey) =>
	as("Owner", async (ctx) => {
		const { CredentialSignIn, flowOf } = await import("@earendil-works/pi-roam/v1/auth");
		const { builtInKindOf } = await import("@earendil-works/pi-roam/v1/providers");
		const { radiusKey: keyIn } = await import("./sign-ins.mjs");
		const Radius = builtInKindOf("radius");
		const sign = await ctx.get(CredentialSignIn, {});
		const attempt = await sign.start({ flow: flowOf(Radius), method: "api_key" }, ctx);
		const asked = await until(sign.attempt, (now) => now?.attempt === attempt && (now.status !== "working" || now.prompt !== null), ctx);
		if (asked.status !== "working") throw new Error(`Radius's sign-in ended: ${JSON.stringify(asked.failure ?? asked.status)}`);
		await sign.answer({ prompt: asked.prompt.prompt, value: keyIn(radiusKey) }, ctx);
		const ended = await until(sign.attempt, (now) => now?.attempt === attempt && now.status !== "working", ctx);
		if (ended.status !== "done") throw new Error(`Radius refused the lab's key: ${JSON.stringify(ended.failure)}`);
		const pi = withTicks(await ctx.get(Workspace, { workspace: "" }), "make");
		const { thing: provider } = await pi.makeThing({ kind: Radius.name, name: "Radius", input: { attempt } }, ctx);
		const { FunctionsKind } = await ourContract("functions");
		const things = await ctx.get(ThingsList, { workspace: "", kind: FunctionsKind.name, from: "here" });
		const [row] = (await until(things.list, (list) => list !== undefined, ctx)).rows;
		const functions = withTicks(await ctx.get(FunctionsKind.contract, { workspace: "", thing: idOf(FunctionsKind, row) }), "edit");
		// Radius lists its models once its key answered: the classifiers say when.
		const listed = async () => (await functions.classifiers({}, ctx)).some((rows) => rows.provider === provider && rows.models.some(({ model }) => model === FUNCTIONS.classifier));
		for (const deadline = Date.now() + 60_000; !(await listed()); await new Promise((done) => setTimeout(done, 1000)))
			if (Date.now() > deadline) throw new Error("Radius lists no Jev for the lab's key after a minute: has the key the scope inference? `lab log`");
		await functions.setModel({ model: { provider, model: FUNCTIONS.model, thinking: "off" } }, ctx);
		// The classifier is the setup's own first choice, as on any Pi signed in to Radius.
		const read = withTicks(await ctx.get(FunctionsKind.contract, { workspace: "", thing: idOf(FunctionsKind, row) }), "read");
		await until(read.settings, (now) => now.classifier?.provider === provider && now.classifier.model === FUNCTIONS.classifier, withAbortSignal(AbortSignal.timeout(60_000), ctx)).catch(() => {
			throw new Error("The setup chose no classifier within a minute, though Radius lists Jev: `lab log`");
		});
		return { text: `Radius/${FUNCTIONS.model}`, classify: `Radius/${FUNCTIONS.classifier}` };
	});

/** A new session in the lab's project; its id. */
export const newSession = (lab, name = `Trial ${new Date().toISOString().slice(11, 19)}`) =>
	as("Owner", async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: lab.project }), "make");
		return (await place.makeWorkspace({ kind: SessionWorkspace.name, name, input: {} }, ctx)).workspace;
	});

/**
 * Sends `text` to `session` (a name of the lab's, `new` or an id) as `by` and waits for its end; with `wake`, an entry
 * kind, until an input of that kind was answered too.
 */
export async function ask(lab, session, text, { seconds = 120, wake, by = "Owner" } = {}) {
	const id = session === "new" ? await newSession(lab) : (lab.sessions[session] ?? session);
	const deadline = Date.now() + seconds * 1000;
	return as(by, async (ctx) => {
		const { run, entries } = await prompt(ctx, await withDeadline(mainFeed(ctx, id), "the session's agent", deadline), text, deadline, wake);
		return { session: id, run, ...summarize(entries) };
	});
}
