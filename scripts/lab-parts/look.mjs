// `lab look`: a place in every variant asked for, its pictures on one sheet, and what went wrong.
import { mkdirSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { failingPlugins } from "./labs.mjs";
import { launch, PEOPLE, personNamed } from "./people.mjs";
import { restyle } from "./restyle.mjs";
import { contactSheet, openScene, serverErrors, sizeOf, sorted, THEMES } from "./scene.mjs";
import { newSession } from "./world.mjs";

const listed = (text, known) =>
	text.split(",").map((each) => {
		if (!known.includes(each)) throw new Error(`${each} is none of ${known.join(", ")}`);
		return each;
	});

const LANDER = ["open lander", "shot lander", "open busy"];

export async function look(lab, { place, as, size, theme, lang, first, step, expect, video, out }) {
	const people = as.split(",").map(personNamed);
	const sizes = size.split(",");
	for (const each of sizes) sizeOf(each); // Before anything opens.
	const themes = listed(theme, THEMES);
	const folder = out === undefined ? mkdtempSync(join(lab.dir, "shots/look-")) : resolve(out);
	mkdirSync(folder, { recursive: true });
	// One new session for all variants, so that they show the same.
	const at = place === "new" ? `/at/w/${await newSession(lab)}` : place;
	const together = [...first, ...step].some((each) => new RegExp(`^(${PEOPLE.join("|")}):`, "i").test(each));
	const lines = [...first, ...step].some((each) => /^(\w+:\s*)?(cut|back)\b/.test(each));
	const fromServer = serverErrors(lab);
	const errors = [];
	const pictures = [];
	const measured = [];
	const videos = [];
	const failures = [];
	const browser = await launch();
	const scene = async (options, steps, shoot) => {
		const opened = await openScene(browser, lab, { place: at, folder, lines, lang, ...options });
		try {
			for (const each of steps) await opened.run(each);
		} catch (error) {
			failures.push(error.message);
		}
		if (shoot || failures.length > 0) await opened.shoot(shoot ? undefined : "first");
		videos.push(...(await opened.close()));
		errors.push(...opened.errors);
		pictures.push(...opened.pictures);
		measured.push(...opened.measured);
	};
	try {
		if (first.length > 0) await scene({ people: together ? people : people.slice(0, 1) }, first, false);
		const scenes = (together ? [people] : people.map((each) => [each])).flatMap((who) =>
			themes.flatMap((themeOf) => sizes.map((sizeOf) => ({ people: who, theme: themeOf, size: sizeOf, video }))),
		);
		if (failures.length === 0) {
			// Steps may change what the next variant sees, so only variants without steps open at once. Without any, `busy`
			// shows its lander's page too, as the landing there is seen on it.
			if (step.length === 0) await Promise.all(scenes.map((each) => scene(each, place === "busy" ? LANDER : [], true)));
			else for (const each of scenes) await scene(each, step, true);
		}
		// Where visible changes are looked at, what one word streaming in costs: see restyle.mjs.
		let restyled;
		if (place === "busy" && failures.length === 0) {
			const opened = await openScene(browser, lab, { place: at, folder, lang, people: people.slice(0, 1), size: "desktop", theme: "dark" });
			try {
				restyled = await restyle(opened.page(people[0]));
			} finally {
				await opened.close();
			}
			errors.push(...opened.errors);
			if (restyled.restyled > restyled.budget)
				failures.push(
					`one element coming into the chat styles ${restyled.restyled} elements anew, more than ${restyled.budget}: a \`:has()\` in a place AGENTS.md ("How it looks") warns of. "restyle" names the rules that do it`,
				);
		}
		const order = scenes.flatMap(({ people: who, theme: t, size: s }) => who.map((person) => `${person}${t}${s}`));
		pictures.sort((a, b) => order.indexOf(a.person + a.theme + a.size) - order.indexOf(b.person + b.theme + b.size));
		const sheet = pictures.length > 0 ? await contactSheet(browser, pictures, join(folder, "sheet.png")) : undefined;
		const failing = failingPlugins(lab);
		if (failing !== undefined) errors.push({ from: "server", text: `plugins that fail in this Pi: ${failing}` });
		const found = sorted([...errors, ...fromServer()], expect);
		return { ok: failures.length === 0 && found.errors.length === 0, sheet, failures, ...found, ...(restyled && { restyle: restyled }), ...(measured.length > 0 && { measured }), pictures: pictures.map(({ file, stillChanging }) => (stillChanging ? `${file} (still changing)` : file)), videos };
	} finally {
		await browser.close();
	}
}
