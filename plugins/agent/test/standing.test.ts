// @ultimate's standing session: one per project, made by an owner, never twice; a removed one is replaced and the
// memory stays. Only that session writes the memory; every session in the project reads it.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	sessionOf,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { person as makePerson, type PagePerson, refused, within } from "@earendil-works/pi-roam/v1/testing";
import type { StandingId } from "../contract.ts";
import {
	as,
	makeStanding,
	otherSession,
	sessionsIn,
	standingIn,
	standingSession,
	type TestProject,
	testProject,
} from "./project.ts";

let p: TestProject;
beforeEach(async () => {
	p = await testProject();
});
afterEach(() => p?.close());

const TABS = { op: "add", slug: "tabs", kind: "decision", line: "Tabs, never spaces", body: "The owner said so." };

function remember(session: SessionId, standing: StandingId, ops: unknown[]) {
	return as(p, session, async (ctx) => (await standingIn(session, standing, ctx)).remember!({ ops }, ctx));
}

function open(standing: StandingId) {
	return as(p, p.owner, async (ctx) => (await standingIn(p.project, standing, ctx)).open!({}, ctx));
}

it("makes exactly one standing session, for an owner only, and refuses a second @ultimate", async () => {
	const ann = await makePerson(p.server, { name: "Ann", in: [p.project], role: "admin" }, context);
	await refused(makeStanding(p, ann), "forbidden", "ownerOnly");
	const standing = await makeStanding(p, p.owner);
	const session = await standingSession(p, standing);
	await assert.rejects(makeStanding(p, p.owner));
	// Opened twice at once: the same one, by its own name.
	assert.deepEqual(await Promise.all([open(standing), open(standing)]), [{ session }, { session }]);
	assert.deepEqual([...(await sessionsIn(p))], [[session, "@ultimate"]]);
});

it("replaces a removed standing session at the next use and keeps the memory", async () => {
	const standing = await makeStanding(p, p.owner);
	const first = await standingSession(p, standing);
	await remember(first, standing, [TABS]);
	const ann = await makePerson(p.server, { name: "Ann", in: [p.project] }, context);
	const openAsAnn = () => as(p, ann, async (ctx) => (await standingIn(p.project, standing, ctx)).open!({}, ctx));
	assert.deepEqual(await openAsAnn(), { session: first });
	await removeSession(first);
	await refused(openAsAnn(), "forbidden", "ownerOnly");
	const { session } = await open(standing);
	assert.notEqual(session, first);
	await as(p, session, async (ctx) => {
		const ref = await standingIn(session, standing, ctx);
		await until(ref.index!, (index) => index?.[0]?.slug === "tabs", within("the memory", ctx));
	});
});

it("lets another session read the memory, never write it", async () => {
	const standing = await makeStanding(p, p.owner);
	await remember(await standingSession(p, standing), standing, [TABS]);
	const other = sessionOf(await otherSession(p, "Errands"));
	const [memory] = await as(p, other, async (ctx) =>
		(await standingIn(other, standing, ctx)).readMemories!({ slugs: ["tabs"] }, ctx),
	);
	assert.equal(memory?.body, TABS.body);
	await refused(remember(other, standing, [{ op: "delete", slug: "tabs" }]), "forbidden");
	// A person writes through @ultimate, not themselves.
	await as(p, p.owner, async (ctx) => assert.equal((await standingIn(p.project, standing, ctx)).remember, undefined));
});

it("gives the memory to a Participant of the project, not to a Viewer nor to a guest of one session", async () => {
	const standing = await makeStanding(p, p.owner);
	const session = await standingSession(p, standing);
	await remember(session, standing, [TABS]);
	const other = sessionOf(await otherSession(p, "Errands"));
	const joined = (role: "viewer" | "participant" | "editor", at: WorkspaceId = p.project) =>
		makePerson(p.server, { name: role, in: [at], role }, context);
	const at = (who: PagePerson, workspace: WorkspaceId = p.project) =>
		as(p, who, async (ctx) => {
			const ref = await standingIn(workspace, standing, ctx);
			const memory = withTicks(ref, "memory");
			return {
				session: ref.session?.value,
				index: (memory && (await until(memory.index, () => true, ctx)))?.map(({ slug }) => slug),
				body: await memory?.readMemories({ slugs: ["tabs"] }, ctx).then(
					([found]) => found?.body,
					() => "refused",
				),
				forgets: withTicks(ref, "edit") !== undefined,
			};
		});
	const whole = { session, index: ["tabs"], body: TABS.body };
	const viewer = await joined("viewer");
	assert.deepEqual(await at(viewer), { session, index: undefined, body: undefined, forgets: false });
	// Pi Roam raises whoever is in a session to Participant on what comes down to it.
	assert.equal((await at(await joined("participant", other), other)).body, "refused");
	assert.equal((await at(await joined("editor", other), other)).index, undefined);
	assert.deepEqual(await at(await joined("participant")), { ...whole, forgets: false });
	const editor = await joined("editor");
	assert.deepEqual(await at(editor), { ...whole, forgets: true });
	await as(p, editor, async (ctx) => (await standingIn(p.project, standing, ctx)).forget!({ slug: "tabs" }, ctx));
	assert.deepEqual((await at(editor)).index, []);
});

it("writes nothing of a batch with one bad op", async () => {
	const standing = await makeStanding(p, p.owner);
	const session = await standingSession(p, standing);
	await remember(session, standing, [TABS]);
	const bad = { op: "update", slug: "nowhere", line: "x" };
	await refused(
		remember(session, standing, [{ op: "delete", slug: "tabs" }, { ...TABS, slug: "two" }, bad]),
		"invalid",
	);
	const kept = await as(p, session, async (ctx) =>
		(await standingIn(session, standing, ctx)).readMemories!({ slugs: ["tabs", "two"] }, ctx),
	);
	assert.deepEqual(
		kept.map(({ slug }) => slug),
		["tabs"],
	);
});

async function removeSession(session: SessionId): Promise<void> {
	await as(p, p.owner, async (ctx) => {
		const move = withTicks(await ctx.get(Workspace, { workspace: p.project }), "move")!;
		await move.removeWorkspace({ workspace: session }, ctx);
	});
}
