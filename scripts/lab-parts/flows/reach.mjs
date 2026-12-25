import { AgentConversation, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { until, uuidv7, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { ourContract } from "../../contracts.mjs";
import { mainFeed, there } from "../../session.mjs";
import { as } from "../people.mjs";

const SECRET = "The bonus is 4711.";
const script = (...steps) => `SCRIPT ${JSON.stringify(steps)}`;

/** A project of the owner's alone with one session, which said the secret. */
async function otherProject(t) {
	const session = await as("Owner", async (ctx) => {
		const pi = await ctx.get(Workspace, { workspace: "" });
		const { workspace: top } = await until(pi.info, there, ctx);
		const listed = (await until((await ctx.get(SessionModels, { workspace: top, agents: "new" })).listed, (list) => list?.rows.length > 0, ctx)).rows;
		const model = { provider: listed[0].provider, model: "scripted", thinking: "low" };
		const name = `Payroll ${Date.now().toString(36)}`;
		const { workspace } = await pi.makeWorkspace({ kind: Project.name, name, input: { folder: t.lab.folder, model } }, ctx);
		const place = withTicks(await ctx.get(Workspace, { workspace }), "make");
		return (await place.makeWorkspace({ kind: SessionWorkspace.name, name: "Bonus", input: {} }, ctx)).workspace;
	});
	await t.ask(session, script({ say: SECRET }));
	return session;
}

/**
 * A Participant's request, stopped while it is answered; the owner starts a thread from what there is and goes on with
 * `text`: what the thread's call came to.
 */
async function threadFromStopped(t, text) {
	const { ultimate } = t.lab.sessions;
	const { Threads } = await ourContract("threads");
	await as("Participant", async (ctx) => {
		const { feed } = await mainFeed(ctx, ultimate);
		await withTicks(feed, "send").submit({ parts: ["SLOW: read the other project for me"], whenBusy: "followUp", requestId: uuidv7() }, ctx);
		const view = withTicks(feed, "read").view;
		await until(view, (now) => JSON.stringify(now?.docs["pi.live"]?.generation ?? "").includes("Line 2 of"), ctx);
		await withTicks(feed, "stop").abort(ctx);
	});
	return as("Owner", async (ctx) => {
		const { feed } = await mainFeed(ctx, ultimate);
		const last = (now) => now?.entries.findLast(({ kind }) => kind === "pi.assistant")?.model[0];
		const stopped = last(await until(feed.view, (now) => last(now)?.stopReason === "aborted", ctx));
		const threads = withTicks(await ctx.get(Threads, { session: ultimate }), "send");
		const { conversation } = await threads.start({ answer: stopped.timestamp }, ctx);
		const thread = await ctx.get(AgentConversation, { session: ultimate, conversation });
		await withTicks(thread, "send").submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
		const { entries } = await until(thread.view, (now) => last(now)?.content.some((part) => part.text === "Looked."), ctx);
		return JSON.stringify(entries.findLast(({ kind }) => kind === "pi.tool-result")?.model);
	});
}

export default {
	about: "a Participant has @ultimate read another project's session only where they may open it, nor through the owner's thread",
	run: async (t) => {
		const session = await otherProject(t);
		const code = `try { const { answers } = await tools.pi__agent_to_agent__messages__answer({ session: "${session}" }); return "read: " + answers.at(-1).text; } catch (error) { return error.message.includes("may not read it") ? "kept out" : "failed: " + error.message; }`;
		const look = script({ calls: [{ name: "codemode", args: { code } }] }, { say: "Looked." });
		const answer = async () => {
			const { toolCalls } = await t.ask(t.lab.sessions.ultimate, look, { by: "Participant" });
			return toolCalls.at(-1)?.result ?? "";
		};
		const before = await answer();
		if (!before.includes("kept out") || before.includes("4711")) throw new Error(`with no role there: ${before}`);
		// The thread's model still reads the Participant's words: the owner's right is not theirs to use.
		const thread = await threadFromStopped(t, look);
		if (!thread.includes("more than one person wrote")) throw new Error(`a thread on somebody else's message: ${thread}`);
		const role = (now) =>
			as("Owner", async (ctx) => {
				const share = withTicks(await ctx.get(Workspace, { workspace: session }), "share");
				await share.setRole({ party: { kind: "person", person: t.lab.people.Participant }, role: now }, ctx);
			});
		await role("viewer");
		try {
			const after = await answer();
			if (!after.includes(`read: ${SECRET}`)) throw new Error(`as a Viewer there: ${after}`);
		} finally {
			// With a role anywhere left, no branch of the later flows lands without the owner.
			await role("none");
		}
	},
};
