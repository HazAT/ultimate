// Reader mode on Pi Roam's own page, on a phone. Skipped without `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` (`npm test` sets both).
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import { ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	ids,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
} from "@earendil-works/pi-roam/v1/testing";
import { World } from "../../threads/test/world.ts";

const skip = BROWSER_SKIP;
const FIELD = "[data-composer] [contenteditable=true]";
const START = 'button[aria-label="Reader mode"]';
const LEAVE = 'button[aria-label="Leave reader mode"]';
const MODE = `document.documentElement.getAttribute("data-ultimate-reader")`;
const there = (selector: string) => `document.querySelector(${JSON.stringify(selector)}) !== null`;
const seen = (selector: string) => `document.querySelector(${JSON.stringify(selector)})?.checkVisibility() === true`;
const says = (text: string) =>
	`[...document.querySelectorAll("[data-ultimate-reader-controls] button")].some((e) => e.textContent === ${JSON.stringify(text)})`;

let w: World;
let page: OpenedPage;
beforeEach(() => {
	w = new World();
});
afterEach(async () => {
	await page?.close(context);
	await w.close();
});

async function open(script: string[], viewport = PHONE) {
	await w.open(script, async (plugins) => {
		page = await openPage({ plugins, as: owner, viewport }, context);
		return page.server;
	});
	return page.browser;
}

async function show(session: SessionId) {
	await page.open(`/at/w/${session}`);
	await page.browser.wait(there("[data-transcript]"));
}

it("hides what is beside the conversation, and Back brings it back with the unsent message", { skip }, async () => {
	const browser = await open(["Hello."]);
	const session = await w.session();
	await w.ask(session, "Hi", "Hello.");
	await show(session);
	await browser.type(FIELD, "Not sent yet");
	await browser.click(START);
	await browser.wait(`${MODE} === "all" && !(${seen(FIELD)}) && ${seen("[data-transcript]")}`);
	await browser.back();
	await browser.wait(`${MODE} === "shell" && ${seen(FIELD)}`);
	assert.match(await browser.text(FIELD), /Not sent yet/);
	await browser.click(START);
	await browser.click(LEAVE);
	await browser.wait(`${MODE} === "shell"`);
	assert.deepEqual(browser.errors, []);
});

it("says that this session asks something or failed, not that another one does", { skip }, async () => {
	const question = { text: "Which one?", questions: [{ text: "This one?", kind: "confirm" }] };
	const browser = await open([callAnswer("ask", question)]);
	browser.allowWarnings("the first session's page is left while parts of it still load");
	const asking = await w.session("Asking");
	await w.send(asking, ROOT_MAIN, "Ask me");
	await show(asking);
	await browser.click(START);
	await browser.wait(says("Question for you"));

	const other = await w.session("Other");
	await show(other);
	await browser.click(START);
	await browser.wait(there(LEAVE));
	await w.asServer(async (ctx) => {
		const at = ids.epochMs(Date.now());
		const summary = { run: "failed", busy: 0, answeredAt: at, main: ids.conversation("1") } as const;
		const facts = { row: other, touchedAt: at, attention: "failed", summary } as const;
		return setRowFacts(await ctx.get(Things, {}), SessionWorkspace, facts, ctx);
	});
	await browser.wait(says("Run failed"));
	assert.equal(await browser.evaluate(says("Question for you")), false);
	assert.deepEqual(browser.errors, []);
});

it("offers nothing on a desktop", { skip }, async () => {
	const browser = await open([], DESKTOP);
	await show(await w.session());
	await browser.wait(seen(FIELD));
	assert.equal(await browser.evaluate(`${there(START)} || ${MODE} !== null`), false);
	assert.deepEqual(browser.errors, []);
});
