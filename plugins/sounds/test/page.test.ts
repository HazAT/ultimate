// The sounds on Pi Roam's page: only of sessions the person sees, read from what is scheduled in the audio context. Nobody hears
// it here. Skipped without `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` (`npm test` sets both).
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import { setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	type OpenedPage,
	openPage,
	type PagePerson,
	person,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { World } from "../../branches/test/world.ts";
import { On } from "../contract.ts";

const skip = BROWSER_SKIP;
/** Notes the tones a page (`it`) asks its audio context for, in the storage that tabs share. */
const NOTES = `
	const start = it.OscillatorNode.prototype.start;
	it.OscillatorNode.prototype.start = function (at) {
		localStorage.setItem("tones", (localStorage.getItem("tones") ?? "") + Math.round(this.frequency.value) + " ");
		return start.call(this, at);
	};`;
/** As if somebody had pressed something in the page, which a browser asks for before it lets one sound. */
const PRESSED = `
	Object.defineProperty(it.navigator, "userActivation", { value: { hasBeenActive: true } });
	it.AudioContext.prototype.resume = async () => {};`;
const inPage = (page: string, code: string) => `((it) => {${code}})(${page})`;
const ANSWERED = "587 494 392 ";

let w: World;
let page: OpenedPage;
afterEach(async () => {
	await page?.close(context);
	await w.close();
});

async function open(as: Parameters<typeof openPage>[0]["as"]) {
	w = new World();
	await w.open([], {}, async (plugins) => {
		page = await openPage({ plugins, as, viewport: DESKTOP }, context);
		return page.server;
	});
	await page.browser.call("Page.addScriptToEvaluateOnNewDocument", { source: inPage("window", NOTES + PRESSED) });
	return page.browser;
}
const switchOn = (who: PagePerson) =>
	w.as(who, async (ctx) => (await ctx.get(MyPreferences, { key: On.name })).set({ version: 1, value: true }, ctx));
const sounded = (text: string) =>
	page.browser.wait(`(localStorage.getItem("tones") ?? "") === ${JSON.stringify(text)}`);
/** An answer in `session`, as its worker reports one. */
const answers = (session: SessionId) =>
	w.asServer(async (ctx) => {
		const at = ids.epochMs(Date.now());
		const summary = { run: "idle", busy: 0, answeredAt: at, main: ids.conversation("1") } as const;
		const facts = { row: session, touchedAt: at, attention: "none", summary } as const;
		return setRowFacts(await ctx.get(Things, {}), SessionWorkspace, facts, ctx);
	});

it("sounds for a guest of one session what happens there, and nothing of another", { skip }, async () => {
	let guest!: PagePerson;
	const browser = await open(async (server) => {
		guest = await person(server, { name: "Gus", in: [], role: "viewer" }, context);
		return guest;
	});
	const { session: other } = await w.started("Docs: not for Gus");
	const things = await thingsStore(w.server.host, context);
	const source = { kind: "person", person: w.owner.person } as const;
	const party = { kind: "person", person: guest.person } as const;
	await things.setRole({ workspace: w.starter, party, role: "viewer", source, by: source }, context);
	await switchOn(guest);
	await page.open(`/at/w/${w.starter}`);
	await browser.wait(`document.querySelector("[data-transcript]") !== null`);
	await answers(other);
	await answers(w.starter);
	await sounded(ANSWERED);
	await answers(other);
	await answers(w.starter);
	await sounded(ANSWERED + ANSWERED);
	assert.deepEqual(browser.errors, []);
});
