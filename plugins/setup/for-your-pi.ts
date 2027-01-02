// After an update, what the new release lists "For your Pi" (`scripts/for-your-pi.json`, carried in its `release.json`):
// told once to Ultimate above all projects, which checks what this Pi uses already and asks the owners about the rest.
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { GlobalNow } from "../agent/contract.server.ts";
import { deliver } from "../shared/deliver.ts";
import { ignoring, isMissing } from "../shared/errors.ts";
import { answer } from "../shared/git.ts";
import { setupPlugin } from "./plugin.ts";
import type { Root } from "./roots.ts";
import { SetupStore, STEPS } from "./store.ts";

/** What a release offers a Pi: what it is, how to see that the Pi uses it, how to adopt it. */
type Item = { readonly id: string; readonly what: string; readonly check: string; readonly adopt: string };
type Release = {
	readonly version: string;
	readonly releases: readonly { readonly version: string; readonly forYourPi?: readonly Item[] }[];
};

/** A step of the setup's for each release it looked at, by its number: so it tells of one once. */
const TOLD = "for your pi ";
/** The branch releases are on, as `scripts/release` makes it. */
const BRANCH = "roam-release";

/**
 * The `release.json` of what runs from `top`, the folder above `plugins/`. A release has it there. A checkout has none:
 * there the release its git knows counts, on `roam-release` of the remote its branch follows, as the maintainer's Pi runs
 * what it releases. `undefined`: neither.
 */
async function releaseAt(top: string): Promise<Release | undefined> {
	const file = await readFile(join(top, "release.json"), "utf8").catch(ignoring(isMissing));
	if (file !== undefined) return JSON.parse(file) as Release;
	if (!existsSync(join(top, ".git"))) return undefined;
	const head = await answer(top, ["symbolic-ref", "--quiet", "HEAD"]);
	if (head === undefined) return undefined;
	const remote = await answer(top, ["for-each-ref", "--format=%(upstream:remotename)", head]);
	if (!remote) return undefined;
	const text = await answer(top, ["show", `refs/remotes/${remote}/${BRANCH}:release.json`]);
	return text === undefined ? undefined : (JSON.parse(text) as Release);
}

/** Of two release numbers (YYYY.M.N), which is higher: above 0 `a`, below 0 `b`. */
function compare(a: string, b: string): number {
	const [x, y] = [a, b].map((each) => each.split(".").map(Number));
	return x![0]! - y![0]! || x![1]! - y![1]! || x![2]! - y![2]!;
}

/** The release `ultimate update` came from, if it updated to `version`: `undefined` for an install and any other way. */
async function updatedFrom(stateDir: string, version: string): Promise<string | undefined> {
	const text = await readFile(join(stateDir, "ultimate-update", "journal.json"), "utf8").catch(ignoring(isMissing));
	if (text === undefined) return undefined;
	const { command, outcome, from, to } = JSON.parse(text);
	return command === "update" && outcome === "updated" && to?.version === version && from?.version
		? String(from.version)
		: undefined;
}

/**
 * Tells Ultimate above all projects what the releases since the one this Pi last looked at offer it, once for each
 * release. The first look, after an install or from a release before these notes, tells nothing, unless `ultimate update`
 * brought this very release: then it tells what came since the one it came from.
 */
export async function offerNews(top: string, stateDir: string, root: Root): Promise<void> {
	const release = await releaseAt(top);
	if (release === undefined) return;
	const store = await root.get(SetupStore, {});
	const steps = (await store.all({}, root)).map(({ step }) => step);
	if (steps.includes(STEPS.undone)) return;
	const told = steps.flatMap((step) => (step.startsWith(TOLD) ? [step.slice(TOLD.length)] : [])).sort(compare);
	const last = told.at(-1);
	// Back to an older one, or this one once more: nothing new.
	if (last !== undefined && compare(last, release.version) >= 0) return;
	const from = last ?? (await updatedFrom(stateDir, release.version));
	const items = new Map<string, Item>();
	if (from !== undefined)
		for (const { version, forYourPi = [] } of release.releases)
			if (compare(version, from) > 0 && compare(version, release.version) <= 0)
				for (const item of forYourPi) items.set(item.id, item);
	if (items.size > 0) {
		const global = await (await root.get(GlobalNow, {}, { readyTimeout: 2_000 })).read({}, root);
		// Before its session is made: at the next look.
		if (global === null) return;
		const text = noteText(from!, release.version, [...items.values()]);
		const id = `for-your-pi-${release.version}`;
		await deliver({ session: global.session, id, text }, { plugin: setupPlugin.name, name: "Update" }, root);
	}
	await store.mark({ steps: [`${TOLD}${release.version}`] }, root);
}

/** What the model reads (English: prompts are never translated). */
function noteText(from: string, to: string, items: readonly Item[]): string {
	return [
		`Ultimate on this Pi went from ${from} to ${to}. Below is what its release notes call worth adopting on a Pi. Offering it is your step after each update, and the card is where the owners decide.`,
		"For each, find out as its Check says whether this Pi uses it already: that only reads. Then ask the owners in one card (`ask`), with one `confirm` question for each that isn't in use, saying what it is and what adopting it changes; what you found goes into the card's text. If all are in use, say so in a line and ask nothing.",
		"Adopt each that gets a yes as its Adopt says: what your own tools reach yourself, what needs work in a project as a message to that project's @ultimate (`pi__agent_to_agent__messages__send`) that says the owners agreed on your card.",
		"",
		...items.map(({ id, what, check, adopt }, at) =>
			[`${at + 1}. ${what} (${id})`, `   Check: ${check}`, `   Adopt: ${adopt}`].join("\n"),
		),
	].join("\n");
}
