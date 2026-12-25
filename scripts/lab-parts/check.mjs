// `lab check`: runs the flows in flows/, one after the other, and prints a table. A flow is a file: see README.md.
import { mkdtempSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fault } from "./faults.mjs";
import { eventually, failingPlugins, labNamed } from "./labs.mjs";
import { launch } from "./people.mjs";
import { contactSheet, openScene, serverErrors, sorted } from "./scene.mjs";
import { ask, newSession } from "./world.mjs";

const FLOWS = join(import.meta.dirname, "flows");

export async function check(lab, wanted) {
	const known = readdirSync(FLOWS).map((file) => file.replace(/\.mjs$/, ""));
	for (const name of wanted) if (!known.includes(name)) throw new Error(`no flow ${name}: ${known.join(", ")}`);
	const folder = mkdtempSync(join(lab.dir, "shots/check-"));
	const browser = await launch();
	const pictures = [];
	const rows = [];
	try {
		for (const name of wanted.length > 0 ? wanted : known) {
			const { about, expect = [], run } = (await import(join(FLOWS, `${name}.mjs`))).default;
			const from = Date.now();
			const fromServer = serverErrors(lab);
			const scenes = [];
			const problems = [];
			const t = {
				lab,
				/** Opens a place: see `openScene`. Its pictures go on the check's sheet. */
				open: async (options) => {
					const scene = await openScene(browser, lab, { folder, ...options });
					scenes.push(scene);
					return scene;
				},
				session: () => newSession(lab, name),
				ask: (session, text, options) => ask(lab, session, text, options),
				eventually,
			};
			let skipped;
			try {
				skipped = await run(t);
			} catch (error) {
				problems.push(error.message);
			}
			// The last look of every page still open, passed or not.
			for (const scene of scenes) await scene.shoot(name).catch((error) => problems.push(error.message));
			for (const scene of scenes) await scene.close();
			const failing = labNamed(lab.id).serverPid ? failingPlugins(lab) : undefined;
			if (failing !== undefined) problems.push(`plugins that fail in this Pi: ${failing}`);
			// A flow that failed between a kill and a start doesn't take the next ones down with it.
			if (!labNamed(lab.id).serverPid) await fault(lab, "start-server");
			const { errors } = sorted([...scenes.flatMap((scene) => scene.errors), ...fromServer()], expect);
			problems.push(...errors.map(({ from: where, person, text }) => `${where}${person ? ` (${person})` : ""}: ${text}`));
			pictures.push(...scenes.flatMap((scene) => scene.pictures));
			const seconds = ((Date.now() - from) / 1000).toFixed(1);
			rows.push(problems.length === 0);
			const word = problems.length > 0 ? "FAILED" : skipped === undefined ? "passed" : "skipped";
			console.log(`${word.padEnd(7)} ${name.padEnd(9)} ${seconds.padStart(5)} s  ${skipped ?? about}`);
			for (const problem of problems) console.log(`          ${problem.split("\n").slice(0, 3).join("\n          ")}`);
		}
		if (pictures.length > 0) console.log(`\npictures  ${await contactSheet(browser, pictures, join(folder, "sheet.png"))}`);
	} finally {
		await browser.close();
	}
	console.log(`${rows.filter(Boolean).length} of ${rows.length} without a problem`);
	return rows.every(Boolean);
}
