// Who reads the chat of a finished branch: @ultimate of its project alone, no more than everybody who reads along may open,
// and nothing of a session that is, or since may have become, Private.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, until, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { person, within } from "@earendil-works/pi-roam/v1/testing";
import { StandingKind } from "../../agent/contract.ts";
import { Told } from "../own.ts";
import { BranchesStore } from "../stored.ts";
import { World } from "./world.ts";

let w: World;
/** A session of the project that isn't @ultimate. */
let other: SessionId;

const chat = (branch: string, by = w.starter) =>
	w.as({ kind: "worker", session: by }, async (ctx) => (await ctx.get(Told, { session: by })).chat({ branch }, ctx));
const words = async (branch: string) => (await chat(branch)).said.map(({ who, text }) => `${who}: ${text}`);
const kept = (session: SessionId) =>
	w.asServer(async (ctx) => (await ctx.get(BranchesStore, {})).chat({ session }, ctx));
const note = (session: SessionId, reader: SessionId) =>
	w.asServer(async (ctx) => (await ctx.get(BranchesStore, {})).note({ session, reader }, ctx));
const setPrivate = (session: SessionId, on: boolean) =>
	w.things((things) => things.setPrivate({ workspace: session, private: on }, context));

/** A branch concluded after its first answer, its session archived; its ids. */
async function concluded(title: string, before: (session: SessionId) => Promise<unknown> = async () => {}) {
	const { session } = await w.started(title, title);
	await w.answered(session);
	await before(session);
	await w.call(session, (work, ctx) => work.conclude({ note: "Done" }, ctx));
	const { branch } = await w.branch("the cleanup", ({ cleanup }) => cleanup.state === "done", title);
	return { session, branch };
}

beforeEach(async () => {
	w = new World();
	await w.open(["true"]);
	other = w.starter;
	w.starter = await w.as(w.owner, async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: w.project }), "make")!;
		const { thing } = await make.makeThing({ kind: StandingKind.name, name: "@ultimate", input: {} }, ctx);
		const held = await ctx.get(StandingKind.contract, { workspace: w.project, thing: thing as never });
		return (await until(held.session!, (session) => session !== null, within("@ultimate", ctx)))!;
	});
	await w.use(w.starter, w.model);
});
afterEach(() => w.close());

it("@ultimate alone, while everybody who reads along may open the session; it stays archived, and goes when deleted", async () => {
	const { session, branch } = await concluded("Salary plan");
	const said = ["Branches: Do: Salary plan", "agent: Seen.", "the note it was concluded with: Done"];
	for (const name of ["salary plan", "Salary", branch, session]) assert.deepEqual(await words(name), said, name);
	await assert.rejects(chat("Salary plan", other), /only @ultimate reads/);
	// A Viewer of the project may open its sessions, so nothing is taken from @ultimate.
	await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
	assert.deepEqual(await words("Salary plan"), said);
	const guest = await person(w.server, { name: "Gus", in: [w.starter], role: "viewer" }, context);
	await assert.rejects(chat("Salary plan"), /there is no branch/);
	const refusal = await chat(branch).then(() => "", String);
	assert.match(refusal, /this branch is private/);
	assert.equal(refusal.includes("Salary"), false);
	const party = { kind: "person", person: guest.person } as const;
	await w.things((things) => things.unsetRole({ workspace: w.starter, party }, context));
	assert.deepEqual(await words(branch), said);

	assert.equal(await w.archived(session), true);
	await w.things((things) => things.removeWorkspace({ workspace: session }, context));
	for (const end = Date.now() + 10_000; (await kept(session)) !== null && Date.now() < end; )
		await new Promise((next) => setTimeout(next, 20));
	assert.equal(await kept(session), null);
	assert.equal(await note(session, w.starter), null);
	// Vic could open it before; whoever could not isn't told apart any more.
	await assert.rejects(chat(branch), /this branch is private/);
});

it("nothing of a Private session, also one that became so after it was restored", async () => {
	const hidden = await concluded("Hidden plan", (session) => setPrivate(session, true));
	assert.equal(await kept(hidden.session), null);
	await assert.rejects(chat("Hidden plan"), /nothing is kept/);

	const { session } = await concluded("Open plan");
	await w.archive(session, false);
	assert.equal((await words("Open plan")).length, 3);
	await setPrivate(session, true);
	await assert.rejects(chat("Open plan"), /is Private/);
	await w.archive(session, true);
	await assert.rejects(chat("Open plan"), /nothing is kept/);
});

it("a note by the session that started it, which told nobody, is that session's alone", async () => {
	const ultimate = w.starter;
	// Without a role @ultimate sees only what it started itself.
	const party = { kind: "agent", session: ultimate } as const;
	await w.as(w.owner, async (ctx) =>
		withTicks(await ctx.get(Workspace, { workspace: w.project }), "share")!.setRole({ party, role: "viewer" }, ctx),
	);
	w.starter = other;
	const { session } = await w.started("Dropped plan", "Dropped plan");
	await w.answered(session);
	const { branch } = await w.branch("its row", () => true, "Dropped plan");
	await w.call(other, (work, ctx) => work.conclude({ branch, note: "Not wanted" }, ctx));
	await w.branch("the cleanup", ({ cleanup }) => cleanup.state === "done", "Dropped plan");
	const { said } = await chat("Dropped plan", ultimate);
	assert.equal(
		said.some(({ text }) => text === "Not wanted"),
		false,
	);
	assert.equal((await note(session, other))?.note, "Not wanted");
});
