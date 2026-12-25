// What our sidebar shows whom, in Pi Roam's own page on a real server with a real repository. Skipped without `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN`
// (`npm test` sets both).
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	openPage,
	owner,
	type PagePerson,
	PHONE,
	person,
	thingsStore,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { StandingKind } from "../../agent/contract.ts";
import { World } from "../../branches/test/world.ts";

const skip = BROWSER_SKIP;
let w: World;
let page: Awaited<ReturnType<typeof openPage>>;

beforeEach(() => {
	w = new World();
});
afterEach(async () => {
	await page?.close(context);
	await w.close();
});

/** A project with @ultimate and a repository. */
async function open(viewport: Viewport = DESKTOP) {
	await w.open([], {}, async (plugins) => {
		page = await openPage({ plugins, as: owner, viewport }, context);
		return page.server;
	});
	const by = { kind: "person", person: w.owner.person } as const;
	const things = await thingsStore(w.server.host, context);
	await things.make({ workspace: w.project, kind: StandingKind.name, name: "@ultimate", input: {}, by }, context);
	return things;
}

/** Makes the page `who`'s from its next load on. */
async function signIn(who: PagePerson) {
	const { token } = await w.asServer(async (ctx) =>
		(await ctx.get(SignIns, {})).issue(
			{ ...who, provider: "test", subject: who.person, label: "test", kind: "browser" },
			ctx,
		),
	);
	await page.open("/_pi-roam/signed-in");
	await page.browser.evaluate(`localStorage.setItem("${SIGN_IN_STORAGE}", "${token}")`);
}

const rail = "[data-ultimate-rail]";
const helpers = `[...document.querySelectorAll("[data-ultimate-helper]")].map((e) => e.dataset.ultimateHelper + " " + e.dataset.ultimateState)`;

it("shows each person only what they may see, on a phone too", { skip }, async () => {
	const things = await open(PHONE);
	const { browser } = page;
	const open1 = await w.started("Docs: for everyone");
	const hidden = await w.started("Docs: only mine", "start-2");
	await things.setPrivate({ workspace: hidden.session, private: true }, context);
	// A branch that never got a session has no row of its own to go by: its starter's is private here.
	await w.edit((edit, ctx) => edit.configure({ setup: ["false"] }, ctx));
	const unmade = { title: "Docs: never started", prompt: "Do it", call: "start-3" };
	await w.call(hidden.session, (work, ctx) => work.start(unmade, ctx));
	await w.branch("the start failing", ({ state }) => state === "failed", unmade.title);
	const viewer = await person(w.server, { name: "Vera", in: [w.project], role: "viewer" }, context);
	const participant = await person(w.server, { name: "Paul", in: [w.project], role: "participant" }, context);
	const guest = await person(w.server, { name: "Gus", in: [w.starter], role: "viewer" }, context);

	const tabs = `[...document.querySelectorAll("[data-ultimate-tab]")].map((e) => e.dataset.ultimateTab)`;
	/** What `who` sees in the drawer and as tabs beside the starter's session. */
	const seenBy = async (who: PagePerson) => {
		await signIn(who);
		await page.open(`/at/w/${w.starter}`);
		await browser.click("[data-coding-rail-open]");
		await browser.wait(`document.querySelector('[data-coding-drawer] [data-coding-row="${w.starter}"]')`);
		if (who !== guest) await browser.wait(`document.querySelector('[data-coding-row="${open1.session}"]')`);
		if (who !== guest) await browser.wait(`${tabs}.includes("Docs: for everyone")`);
		return browser.evaluate<{ text: string; tabs: string[]; makes: boolean }>(
			`({ tabs: ${tabs}, text: document.querySelector("[data-coding-drawer]").textContent, makes: document.querySelector("${rail} [data-coding-new]") !== null })`,
		);
	};
	for (const who of [viewer, participant, guest]) {
		const { text, tabs, makes } = await seenBy(who);
		// The last one is the session they are in.
		assert.deepEqual(tabs.slice(0, -1), who === guest ? [] : ["@ultimate", "Docs: for everyone"], who.name);
		assert.equal(text.includes("Docs: for everyone"), who !== guest, who.name);
		assert.equal(text.includes("Docs: only mine"), false, who.name);
		assert.equal(text.includes("Docs: never started"), false, who.name);
		assert.equal(text.includes("ULTIMATE") || text.includes("@ultimate"), who !== guest, who.name);
		assert.equal(makes, false, who.name);
	}
	assert.deepEqual(browser.errors, []);
});

/** Has `session`'s agent start a helper per name in `names`; one called "fails…" fails, the others work for an hour. */
async function helps(session: SessionId, names: string[]) {
	const work = await w.scripted([callAnswer("bash", { command: "sleep 3600" })]);
	const fail = await w.scripted([callAnswer("none", {}).replace("{}", "{secret")]);
	const spawns = names.map((name) => {
		const model = name.startsWith("fails") ? fail : work;
		return `await tools.pi__subagents__tools__spawn(${JSON.stringify({ name, task: "Do it", model })});`;
	});
	await w.answered(session);
	await w.use(
		session,
		await w.scripted(["", callAnswer("codemode", { code: `${spawns.join(" ")} return 1` }), "Started."]),
	);
	await w.say(session, "Get help");
}

it(
	"hangs helpers under whoever started them, a crowd as one line, and nobody's a reader may not know of",
	{ skip },
	async () => {
		const things = await open();
		const { browser } = page;
		const few = await w.started("Docs: for everyone");
		const hidden = await w.started("Docs: only mine", "start-2");
		const crowd = await w.started("Docs: a crowd", "start-3");
		await helps(few.session, ["review-1", "fails-1"]);
		await helps(hidden.session, ["secret-helper"]);
		await helps(crowd.session, ["one", "two", "three", "four"]);
		await things.setPrivate({ workspace: hidden.session, private: true }, context);
		await page.open(`/at/w/${w.starter}`);
		// Those that failed first; four are one line.
		await browser.wait(
			`${helpers}.join() === "secret-helper working,fails-1 failed,review-1 working" || ${helpers}.join() === "fails-1 failed,review-1 working,secret-helper working"`,
		);
		await browser.wait(`document.querySelector('[data-ultimate-helpers="4"]')`);
		assert.equal(
			await browser.evaluate(`document.querySelector('[data-ultimate-helpers="4"]').ariaLabel`),
			"Helpers of Docs: a crowd: 4 helpers",
		);
		await browser.evaluate(`document.querySelector('[data-ultimate-helpers="4"]').click()`);
		await browser.wait(`document.querySelector('[data-ultimate-helper="four"]')`);

		const viewer = await person(w.server, { name: "Vera", in: [w.project], role: "viewer" }, context);
		await signIn(viewer);
		await page.open(`/at/w/${w.starter}`);
		await browser.wait(`${helpers}.join().startsWith("fails-1 failed,review-1 working")`);
		assert.equal(await browser.evaluate(`document.documentElement.outerHTML.includes("secret-helper")`), false);
		assert.equal(await browser.evaluate(`document.documentElement.outerHTML.includes("only mine")`), false);
		// A helper opens in its tab beside its session's chat, for a Viewer too. Last, as Pi Roam warns when a page is left while its
		// list of models loads.
		await browser.click('[data-ultimate-helper="review-1"]');
		await browser.wait(
			`location.pathname.includes("${few.session}") && location.pathname.includes("pi.subagents.pane")`,
		);
		await browser.wait(
			`[...document.querySelectorAll('[role="tab"]')].some((e) => e.textContent.includes("review-1"))`,
		);
		assert.deepEqual(browser.errors, []);
	},
);
