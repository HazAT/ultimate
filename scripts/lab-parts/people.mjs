// Who uses the lab's Pi: its owner, and an Editor, a Participant and a Viewer of the project, each joined through an
// invite in a browser of their own. Their sign-ins are 0600 files in the lab's folder; links are used, never printed.
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, INVITE_PATH, Me, until, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { chromium } from "playwright-core";
import { CACHE, CHROMIUM, connect, keepSignIn, ORIGIN, ownerToken, STATE, tokenIn } from "../owner.mjs";
import { there } from "../session.mjs";
import { labNamed } from "./labs.mjs";

const GUESTS = ["Editor", "Participant", "Viewer"];
export const PEOPLE = ["Owner", ...GUESTS];

/** The person `name` names, in any case. */
export function personNamed(name) {
	const found = PEOPLE.find((each) => each.toLowerCase() === name.trim().toLowerCase());
	if (found === undefined) throw new Error(`nobody is called ${name}: ${PEOPLE.join(", ")}`);
	return found;
}

export const stateOf = (person) => (person === "Owner" ? STATE : join(CACHE, `${person}.json`));
export const launch = () => chromium.launch({ executablePath: CHROMIUM, headless: true });

/** Runs `work(ctx)` as `person` over Pi Roam's own API, on a connection of its own: a killed server ends an open one. */
export async function as(person, work) {
	// A client waits for a server that is down; say so instead.
	await fetch(ORIGIN).catch(() => {
		throw new Error("the lab's server does not answer: `lab fault start-server`, or `lab log`");
	});
	const host = await connect(await (person === "Owner" ? ownerToken() : tokenIn(stateOf(person))));
	try {
		return await host.root(work, context);
	} finally {
		await host.close(context);
	}
}

const sharing = async (ctx, workspace) => withTicks(await ctx.get(Workspace, { workspace }), "share");

/** Signs the owner in and lets the guests join `project`; their ids. */
export async function joinAll(project, browser) {
	const ids = {};
	for (const person of GUESTS) {
		const { url } = await as("Owner", async (ctx) => (await sharing(ctx, project)).invite({ role: person.toLowerCase() }, ctx));
		const own = await browser.newContext();
		const page = await own.newPage();
		await page.goto(new URL(url, ORIGIN).href);
		await page.locator("#name").fill(person);
		await page.locator("#join button").click();
		await page.waitForURL((at) => !at.pathname.startsWith(INVITE_PATH));
		await keepSignIn(page, stateOf(person));
		await own.close();
		ids[person] = (await as(person, async (ctx) => until((await ctx.get(Me, {})).me, there, ctx))).person;
	}
	return ids;
}

export const signInOwner = (browser) => ownerToken(browser);

/** Takes the guests' roles in `project`, and in that of the place `busy`, back (`present: false`), or gives them again. */
export const setGuests = (project, ids, present) =>
	as("Owner", async (ctx) => {
		const { busy } = labNamed();
		for (const each of busy === undefined ? [project] : [project, busy]) {
			const place = await sharing(ctx, each);
			for (const [name, person] of Object.entries(ids)) {
				const party = { kind: "person", person };
				if (present) await place.setRole({ party, role: name.toLowerCase() }, ctx);
				else await place.unsetRole({ party }, ctx);
			}
		}
	});
