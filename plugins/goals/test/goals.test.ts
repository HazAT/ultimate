// Goals on a real server: who may do what, and a lost role.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { callerKeyOf, type SessionId } from "@earendil-works/pi-roam/v1";
import { SessionAccess } from "@earendil-works/pi-roam/v1/server";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { answered, code, resultsOf } from "../../crew/test/world.ts";
import { World } from "./world.ts";

const away = { handsOff: true, criteria: ["It runs", "It is documented"] };

let w: World;
beforeEach(async () => {
	w = new World();
	await w.open();
});
afterEach(() => w.close());

describe("hands-off", () => {
	it("says so when its person loses their role, and stops deciding for them; an archive is no loss", async () => {
		const pat = await w.member("Pat", "participant");
		const { goal } = await w.begin(pat, away);
		await w.reminder(goal, (now) => now !== null);
		await w.archive(true);
		await w.look();
		await w.archive(false);
		assert.equal((await w.goal(() => true)).handsOff!.lost, false);
		await w.setRole(pat, "viewer");
		const { decisions, handsOff } = await w.step({ kind: "decide", question: "Q", picked: "P", reason: "R" });
		assert.deepEqual([handsOff!.lost, decisions[0]!.for], [true, ""]);
		await w.reminder(goal, (now) => now === null);
		const lost = (await w.told(2))[1]!;
		assert.equal(lost.author, "plugin Goals");
		assert.match(lost.text, /no longer hands-off/);
	});
});

describe("who may", () => {
	it("an Editor all, a Participant their own, a Viewer read, a guest of another session nothing", async () => {
		const [ed, pat, vic] = [
			await w.member("Ed", "editor"),
			await w.member("Pat", "participant"),
			await w.member("Vic", "viewer"),
		];
		const other = await w.session();
		const [guest, here] = [
			await w.member("Gus", "participant", other),
			await w.member("Hal", "participant", w.ultimateSession),
		];
		const { goal } = await w.begin(w.owner);
		const mays = await Promise.all([ed, pat, vic].map(async (who) => (await w.board(who))?.may));
		assert.deepEqual(mays, ["edit", "start", "see"]);
		assert.equal(await w.board(guest, () => true, other), null);
		assert.equal((await w.board(here, (now) => now !== null, w.ultimateSession))!.may, "start");
		await w.step({ kind: "pause", reason: "A choice" });
		assert.deepEqual(await Promise.all([ed, pat, vic].map((who) => w.waits(who))), ["you", "you", "others"]);
		assert.deepEqual([await w.waits(guest, other), await w.waits(w.ultimateSession)], ["nobody", undefined]);

		const end = { kind: "end" } as const;
		await assert.rejects(w.press(pat, goal, end), /whoever started a goal and Editors/);
		await assert.rejects(w.press(pat, goal, { kind: "handsOff", on: true }), /whoever started/);
		await assert.rejects(w.press(vic, goal, end), /no such tick/);
		await w.press(ed, goal, end);
		await assert.rejects(w.begin(vic), /no such tick/);
		await assert.rejects(w.begin(guest, {}, other), /may not write to @ultimate/);
		const own = await w.begin(pat);
		assert.equal((await w.press(pat, own.goal, end)).end!.by, "Pat");
		await assert.rejects(w.press(w.owner, own.goal, end), /has ended/);
	});

	it("no agent starts, frees or ends a goal, by the page's calls or around their ticks", async () => {
		const other = await w.session();
		const { goal } = await w.begin(w.owner);
		for (const agent of [w.ultimateSession, other] as SessionId[]) {
			await assert.rejects(w.begin(agent, away), /no such tick/);
			await assert.rejects(w.press(agent, goal, { kind: "handsOff", on: true }), /no such tick/);
			await assert.rejects(w.press(agent, goal, { kind: "end" }), /no such tick/);
			// The methods themselves, had a tick let them through.
			await w.held(agent, async (held, ctx) => {
				const all = held as unknown as Record<
					"start" | "press",
					(args: object, at: typeof ctx) => Promise<unknown>
				>;
				const start = { text: "Mine", criteria: [], proposed: false, handsOff: true, call: "x" };
				await assert.rejects(async () => all.start(start, ctx));
				await assert.rejects(async () => all.press({ goal, press: { kind: "handsOff", on: true } }, ctx));
			});
		}
		await assert.rejects(w.step({ kind: "met", n: 1 }, other), /only @ultimate/);
		await assert.rejects(w.step({ kind: "met", n: 1 }, w.owner), /no such tick/);
		assert.equal(await w.desk(other), null);
		const now = await w.goal(() => true);
		assert.deepEqual([now.handsOff, now.end], [null, null]);
	});

	it("hands-off lends nothing: @ultimate and a session begun under the goal may what they could without", async () => {
		const rights = async () => {
			const begun = await w.session();
			return w.asServer(async (ctx) => {
				const found: unknown[] = [];
				for (const agent of [w.ultimateSession, begun])
					for (const session of [w.ultimateSession, begun]) {
						const callerKey = callerKeyOf({ kind: "agent", session: agent });
						found.push((await ctx.get(SessionAccess, { session, callerKey })).answer.value?.ticks ?? null);
					}
				return found;
			});
		};
		const before = await rights();
		const { goal } = await w.begin(w.owner, away);
		await w.reminder(goal, (now) => now !== null);
		assert.deepEqual(await rights(), before);
	});
});

describe("@ultimate", () => {
	const call = (verb: string, args: object) => `await tools.ultimate__goals__goals__${verb}(${JSON.stringify(args)})`;

	it("keeps the goal from its threads", async () => {
		await w.answers([
			"Working on it.",
			"Working on it.",
			code(`return ${call("decide", { question: "Q", picked: "P", reason: "R" })}`),
			"No.",
		]);
		await w.begin(w.owner, away);
		await w.told(1);
		// The thread starts from the answer to that news: the script's place is the number of answers before it.
		const answers = (all: readonly EntryRecord[]) => all.filter(({ kind }) => kind === "pi.assistant").length;
		await w.entries(w.ultimateSession, "both answers", (all) => answers(all) === 2);
		const thread = await w.thread();
		await w.sayIn(thread, "Decide it");
		const entries = await w.entries(w.ultimateSession, "the thread's answer", answered("No."), thread);
		assert.match(resultsOf(entries).at(-1)!, /only @ultimate's main conversation/);
		assert.equal((await w.goal(() => true)).decisions.length, 0);
	});
});
