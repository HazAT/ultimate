// Two linked projects, on a real server: only an owner's own words link them; then their @ultimates write to each other in
// any run, and such a message is never a person's word; a direction pauses for a reader who may not read where it comes
// from; the cap holds; and once it ended nothing goes.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { drawnInput, type InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { type PagePerson, person, within } from "@earendil-works/pi-roam/v1/testing";
import { GlobalKind, StandingKind } from "../../agent/contract.ts";
import { agentsOf } from "../../shared/agents.ts";
import { type LineData, type LinkedData, LinkedEntry, LinkLine } from "../linked.ts";
import { answered, code, resultsOf, World } from "./world.ts";

const w = new World();
let garden: WorkspaceId;
let shop: SessionId;
let gardens: SessionId;
let global: SessionId;
let runs = 0;
const tried = (call: string) =>
	`await (async () => { try { return JSON.stringify(await ${call}) ?? "done"; } catch (error) { return "refused: " + error.message; } })()`;
const tool = (name: string, args: object) => tried(`tools.ultimate__crew__tools__${name}(${JSON.stringify(args)})`);
const link = (project: string) => tool("link", { projects: [project] });
const write = (project: string, message = "Mind the shared API") => tool("write_linked", { project, message });

const placeOf = (session: SessionId) => (session === gardens ? garden : session === global ? pi : w.project);
let pi: WorkspaceId;
const answersIn = async (session: SessionId) =>
	(await w.entries(session, "it", () => true)).filter(({ kind }) => kind === "pi.assistant").length;

/** Waits until `session` rests, also after what a linked message woke there. */
const settled = (session: SessionId) =>
	w.asServer(async (ctx) => {
		const agent = (await agentsOf(session, ctx))!;
		for (let still = 0; still < 3; still++) {
			await until(
				agent.conversations,
				({ rows }) => rows.every(({ run }) => run.kind !== "busy"),
				within("rest", ctx),
			);
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
	});

/** Has the next run of `session` make `calls` in one script; answers what tells its end. */
async function next(session: SessionId, calls: string[]): Promise<string> {
	await settled(session);
	const end = `Done ${++runs}.`;
	const before = Array.from({ length: await answersIn(session) }, () => "(answered)");
	const script = [...before, code(`return [${calls.join(", ")}].join("\\n---\\n")`), end];
	await w.setModel(session, await w.model(script, placeOf(session)));
	return end;
}
/** What each call of the run that says `end` came to. */
async function came(session: SessionId, end: string): Promise<string[]> {
	const entries = await w.entries(session, end, answered(end));
	const at = entries.findIndex((entry) => answered(end)([entry]));
	const text = (JSON.parse(resultsOf(entries.slice(at - 1, at)).at(-1)!) as { text: string }[]).map((p) => p.text);
	const said = text.join("");
	const from = said.indexOf("Output:\n");
	return from < 0 ? [`refused: ${said}`] : said.slice(from + "Output:\n".length).split("\n---\n");
}
async function asked(who: PagePerson, session: SessionId, words: string, ...calls: string[]): Promise<string[]> {
	const end = await next(session, calls);
	await w.say(session, words, who);
	return came(session, end);
}
/** Server code's input to `session`, as another agent's message. */
const fromAgent = (session: SessionId, from: SessionId) =>
	w.asServer(async (ctx) => {
		const author: InputAuthor = { kind: "agent", session: from, name: "@ultimate" };
		await (await ctx.get(SessionControl, { session })).send(
			{ text: "Look", author, requestId: uuidv7(), whenBusy: "steer" },
			ctx,
		);
	});
/** Has `session` make `calls` in the run another agent's message wakes. */
async function woken(session: SessionId, from: SessionId, ...calls: string[]): Promise<string[]> {
	const end = await next(session, calls);
	await fromAgent(session, from);
	return came(session, end);
}
const drawn = async <T>(session: SessionId, kind: string, count: number) =>
	(await w.entries(session, `${count} of ${kind}`, (all) => all.filter((each) => each.kind === kind).length >= count))
		.filter((each) => each.kind === kind)
		.map((entry) => drawnInput(entry)!.data as T);
const setRole = (who: PagePerson, workspace: WorkspaceId, role: "viewer" | "none") =>
	w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
		await share.setRole({ party: { kind: "person", person: who.person }, role }, ctx);
	});

const makeUltimate = (workspace: WorkspaceId, Kind: typeof StandingKind | typeof GlobalKind, name: string) =>
	w.asOwner(async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace }), "make")!;
		const { thing } = await make.makeThing({ kind: Kind.name, name, input: {} }, ctx);
		const ref = await ctx.get(Kind.contract, { workspace, thing: thing as never });
		return (await until(ref.session!, (session) => session !== null, within(name, ctx)))!;
	});

before(async () => {
	await w.open();
	shop = await w.ultimate();
	garden = await w.makeProject("Garden");
	gardens = await makeUltimate(garden, StandingKind, "@ultimate");
	pi = await w.asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	global = await makeUltimate(pi, GlobalKind, "Ultimate");
});
after(() => w.close());

it("links on an owner's own words alone, and nothing goes before", async () => {
	const [before] = await woken(shop, gardens, write("Garden"));
	assert.match(before!, /^refused: .*not linked with Garden/);
	assert.match((await woken(shop, gardens, link("Garden")))[0]!, /^refused: .*only an owner/);
	const pat = await person(w.server, { name: "Pat", in: [w.project], role: "participant" }, context);
	assert.match((await asked(pat, shop, "Link us with Garden", link("Garden")))[0]!, /^refused: .*only an owner/);
	assert.match((await asked(w.owner, shop, "Link us with Garden", link("Garden")))[0]!, /"again":false/);
	await setRole(pat, w.project, "none");
	for (const session of [shop, gardens]) {
		const [line] = await drawn<LineData>(session, LinkLine.kind, 1);
		assert.deepEqual([line!.made, line!.projects], [true, ["Shop", "Garden"]]);
	}
});

it("has linked @ultimates write in any run, and such a message is nobody's word there", async () => {
	const work = await w.session(["Seen."], garden);
	// The run that the message wakes answers with the tool, and gets nothing a person's word would give.
	const end = await next(shop, [
		write("Garden", "Noted"),
		tool("pass_on", { to: gardens, note: "" }),
		tool("link", { projects: ["Garden"] }),
		tried(`tools.pi__agent_to_agent__messages__send({ session: "${gardens}", message: "Hi" })`),
		tried(`tools.pi__agent_to_agent__messages__answer({ session: "${work}", entries: 5 })`),
	]);
	const [sent] = await woken(gardens, shop, write("Shop", "The API changes on Monday"));
	assert.match(sent!, /"project":"Shop"/);
	const [message] = await drawn<LinkedData>(shop, LinkedEntry.kind, 1);
	assert.equal(message!.message, "The API changes on Monday");
	assert.equal(message!.from, gardens);
	const [answer, passed, linked, sentBack, read] = await came(shop, end);
	assert.match(answer!, /"project":"Garden"/);
	assert.match(passed!, /^refused: .*only the words of one person/);
	assert.match(linked!, /^refused: .*only an owner/);
	assert.match(sentBack!, /^refused: .*write_linked/);
	assert.match(read!, /^refused: .*another project/);
	assert.equal((await drawn<LinkedData>(gardens, LinkedEntry.kind, 1))[0]!.message, "Noted");
});

it("pauses a direction for a reader who may not read where it comes from", async () => {
	const rita = await person(w.server, { name: "Rita", in: [garden], role: "viewer" }, context);
	assert.match((await woken(shop, gardens, write("Garden")))[0]!, /^refused: .*paused/);
	assert.match((await woken(gardens, shop, write("Shop")))[0]!, /"day":/);
	await setRole(rita, garden, "none");
});

it("holds the cap of a link both ways together, and ends it on an owner's word", async () => {
	const many = Array.from({ length: 8 }, (_, at) => write("Garden", `Step ${at}`));
	const said = await woken(shop, gardens, ...many);
	assert.match(said.at(-2)!, /"hour":0/);
	assert.match(said.at(-1)!, /^refused: .*10 messages this hour/);
	assert.match(
		(await asked(w.owner, gardens, "End the link with Shop", tool("unlink", { projects: ["Shop"] })))[0]!,
		/"projects"/,
	);
	assert.match((await woken(gardens, shop, write("Shop")))[0]!, /^refused: .*not linked/);
	const lines = await drawn<LineData>(shop, LinkLine.kind, 2);
	assert.equal(lines.at(-1)!.made, false);
});

it("is linked by Ultimate above all projects on an owner's words, which hears of it too", async () => {
	const both = { projects: ["Shop", "Garden"] };
	assert.match((await asked(w.owner, global, "Link Shop and Garden", tool("link", both)))[0]!, /"again":false/);
	const lines = await drawn<LineData>(global, LinkLine.kind, 1);
	assert.deepEqual(lines.at(-1)!.projects, ["Shop", "Garden"]);
});
