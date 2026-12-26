// Automations on a real server: who may see, make and change them, and whose right each fires on.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { AutomationId, Schedule } from "../contract.ts";
import { World } from "./world.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const every = (ms: number): Schedule => ({ kind: "every", ms });

let w: World;
beforeEach(() => {
	w = new World();
});
afterEach(() => w.close());

describe("who may", () => {
	beforeEach(() => w.open());

	it("a Viewer sees and changes nothing, a Participant changes only their own, an Editor all", async () => {
		const [vera, pat, paul, ed] = await Promise.all([
			w.person("Vera", "viewer"),
			w.person("Pat", "participant"),
			w.person("Paul", "participant"),
			w.person("Ed", "editor"),
		]);
		const { automation } = await w.create(pat, every(HOUR));
		assert.deepEqual(
			(await w.seen(vera)).map(({ madeBy, mayUse, mayRemove }) => [madeBy, mayUse, mayRemove]),
			[[{ kind: "person", person: pat.person, name: "Pat" }, false, false]],
		);
		await assert.rejects(w.create(vera, every(HOUR)), /no write here/);
		assert.deepEqual(
			(await w.seen(paul)).map(({ mayUse, mayRemove }) => [mayUse, mayRemove]),
			[[false, false]],
		);
		for (const verb of ["pause", "resume", "run", "remove", "update"] as const)
			await assert.rejects(
				w.list(paul, (list, ctx) => list[verb]({ automation }, ctx) as Promise<unknown>),
				/no automation you may change/,
			);
		assert.deepEqual(
			(await w.seen(pat)).map(({ mayUse, mayRemove }) => [mayUse, mayRemove]),
			[[true, true]],
		);
		await w.list(pat, (list, ctx) => list.pause({ automation }, ctx));
		// Resumed by the Editor, it runs on theirs from now on.
		const { setBy } = await w.list(ed, (list, ctx) => list.resume({ automation }, ctx));
		assert.deepEqual(setBy, { kind: "person", person: ed.person, name: "Ed" });
		await w.list(w.owner, (list, ctx) => list.remove({ automation }, ctx));
		assert.deepEqual(await w.seen(pat), []);
	});

	it("a Viewer pauses and deletes what they made or set before, and does nothing else", async () => {
		const [pat, vera, paul] = await Promise.all([
			w.person("Pat", "participant"),
			w.person("Vera", "viewer"),
			w.person("Paul", "participant"),
		]);
		const [mine, asked, later, theirs] = [
			await w.create(pat, every(HOUR)),
			await w.create(w.session, every(HOUR), { asker: pat }),
			await w.create(pat, every(HOUR)),
			await w.create(w.owner, every(HOUR)),
		].map(({ automation }) => automation) as [AutomationId, AutomationId, AutomationId, AutomationId];
		await w.setRole(pat, "viewer");
		const shown = new Map((await w.seen(pat)).map((row) => [row.automation, [row.mayUse, row.mayRemove]]));
		assert.deepEqual(
			[shown.get(mine), shown.get(asked), shown.get(theirs)],
			[
				[false, true],
				[false, true],
				[false, false],
			],
		);
		// Nobody else's, by nobody: neither by one who may read, nor by another Participant.
		for (const verb of ["pause", "remove"] as const) {
			await assert.rejects(w.stop(pat, verb, theirs), /no automation you may change/);
			for (const other of [vera, paul])
				await assert.rejects(w.stop(other, verb, mine), /no automation you may change/);
		}
		for (const automation of [mine, asked]) await w.stop(pat, "pause", automation);
		assert.deepEqual(
			new Set((await w.seen(pat)).map(({ automation, state }) => `${automation} ${state}`)),
			new Set([`${mine} paused`, `${asked} paused`, `${later} on`, `${theirs} on`]),
		);
		// All else needs the tick they no longer have.
		await assert.rejects(
			w.list(pat, (list, ctx) => list.resume({ automation: mine }, ctx)),
			/no write here/,
		);
		for (const automation of [mine, asked]) await w.stop(pat, "remove", automation);
		// With no role but in another session, too, and with none at all nothing.
		const other = await w.makeSession("Other");
		await w.setRole(pat, "none");
		await assert.rejects(w.stop(pat, "remove", later));
		await w.setRole(pat, "viewer", other);
		await w.stop(pat, "remove", later, other);
		assert.deepEqual(
			(await w.seen(vera)).map(({ automation }) => automation),
			[theirs],
		);
		// It is for people: agents go by the right of whoever asked.
		await assert.rejects(w.stop(w.session, "pause", theirs), /no stop here/);
	});

	it("who stops their own learns no session's name from it", async () => {
		const other = await w.makeSession("Secret");
		const gus = await w.person("Gus", "editor", w.session);
		const { automation } = await w.create(other, every(HOUR), { asker: w.owner });
		await w.list(gus, (list, ctx) => list.update({ automation, name: "Now" }, ctx), w.session);
		await w.setRole(gus, "viewer", w.session);
		const paused = await w.stop(gus, "pause", automation, w.session);
		assert.match(JSON.stringify(paused), /"state":"paused"/);
		assert.doesNotMatch(JSON.stringify([paused, await w.seen(gus, w.session)]), /Secret/);
	});

	it("whoever loses the right to write: it pauses instead of firing, and an Editor may take it over", async () => {
		w.stopClock();
		const pat = await w.person("Pat", "participant");
		const { automation } = await w.create(pat, every(MINUTE));
		await w.setRole(pat, "viewer");
		await w.pass(MINUTE);
		const now = await w.until(automation, "paused", ({ state }) => state === "paused");
		assert.deepEqual([now.problem, now.sentAt], ["right", null]);
		await assert.rejects(
			w.list(pat, (list, ctx) => list.resume({ automation }, ctx)),
			/no write here/,
		);
		await w.list(w.owner, (list, ctx) => list.resume({ automation }, ctx));
		await w.pass(MINUTE);
		assert.equal((await w.fired(1)).length, 1);
	});

	it("nobody sees or waits for a session they have no role in", async () => {
		const other = await w.makeSession("Private");
		const guest = await w.person("Gus", "participant", w.session);
		await w.create(w.owner, every(HOUR), { session: other });
		const mine = await w.create(w.owner, every(HOUR));
		assert.deepEqual(
			(await w.seen(guest, w.session)).map(({ automation }) => automation),
			[mine.automation],
		);
		const attempt = (schedule: Schedule, session: SessionId) =>
			w.list(
				guest,
				(list, ctx) => list.create({ session, name: "x", text: "x", schedule, call: "1" }, ctx),
				w.session,
			);
		await assert.rejects(attempt(every(HOUR), other), /may not write/);
		await assert.rejects(attempt({ kind: "answer", session: other }, w.session), /may not read/);
	});

	it("an agent acts for the person who asked, never beyond them", async () => {
		const other = await w.makeSession("Other");
		const [pat, guest] = [await w.person("Pat", "participant"), await w.person("Gus", "participant", w.session)];
		const ofOwner = await w.create(w.owner, every(HOUR));
		// The agent is an Editor of its session; Pat isn't.
		await assert.rejects(
			w.list(w.session, (list, ctx) => list.remove({ automation: ofOwner.automation, asker: pat.person }, ctx)),
			/no automation you may change/,
		);
		// Agent to agent lets it write to the other session; the guest may not.
		await assert.rejects(w.create(w.session, every(HOUR), { session: other, asker: guest }), /may not write/);
		const { setBy } = await w.create(w.session, every(HOUR), { session: other, asker: pat });
		assert.deepEqual(setBy, {
			kind: "agent",
			session: w.session,
			name: "Errands",
			asker: { person: pat.person, name: "Pat" },
		});
	});

	it("an agent lists for a guest only what the guest may see", async () => {
		const other = await w.makeSession("Other");
		const guest = await w.person("Gus", "participant", w.session);
		await w.create(w.session, every(HOUR), { session: other, asker: w.owner });
		const mine = await w.create(w.owner, every(HOUR));
		const listed = (asker: typeof guest) =>
			w.list(w.session, async (list, ctx) =>
				(await list.list({ asker: asker.person }, ctx)).map((row) => row.automation),
			);
		assert.deepEqual(await listed(guest), [mine.automation]);
		assert.equal((await listed(w.owner)).length, 2);
	});

	it("an agent whose asker lost their role sends nothing", async () => {
		w.stopClock();
		const pat = await w.person("Pat", "participant");
		const { automation } = await w.create(w.session, every(MINUTE), { asker: pat });
		await w.setRole(pat, "none");
		await w.pass(MINUTE);
		assert.equal((await w.until(automation, "paused", ({ state }) => state === "paused")).problem, "right");
	});

	it("the bar is for those who may write there: one press sends as that person and takes it away for all", async () => {
		const [vera, pat, ed] = await Promise.all([
			w.person("Vera", "viewer"),
			w.person("Pat", "participant"),
			w.person("Ed", "editor"),
		]);
		const guest = await w.person("Gus", "participant", await w.makeSession("Other"));
		const { automation } = await w.bar(41);
		assert.equal((await w.barFor(pat, true))?.automation, automation);
		for (const nobody of [vera, guest, w.session])
			await assert.rejects(w.barFor(nobody, true), /for the people who may write/);

		await w.press(pat, automation, "compact");
		await w.press(ed, automation, "improve");
		assert.deepEqual(await w.sentBy(1), [[pat.person, "Compact now."]]);
		assert.equal(await w.barFor(ed, false), null);

		const schedule = { kind: "context", above: 60 } as const;
		for (const who of [vera, pat])
			await assert.rejects(w.list(who, (list, ctx) => list.update({ automation, schedule }, ctx)));
		await w.list(ed, (list, ctx) => list.update({ automation, schedule }, ctx));
		// It never becomes one with a time of its own.
		await assert.rejects(
			w.list(ed, (list, ctx) => list.run({ automation }, ctx)),
			/has no time of its own/,
		);
		await assert.rejects(
			w.list(ed, (list, ctx) => list.update({ automation, schedule: every(HOUR) }, ctx)),
			/has no time of its own/,
		);
	});
});
