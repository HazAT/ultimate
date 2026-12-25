// What a lab's Pi has to try things on: a project with a git repository, its checks, @ultimate, and sessions.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { DefaultApp, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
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
