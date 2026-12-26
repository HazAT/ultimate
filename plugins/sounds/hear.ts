// Decides whether something that happened sounds here: once per event, however many tabs of this browser are open.
import { reportError } from "@earendil-works/pi-roam/v1";
import type { Volume } from "./contract.ts";
import { soundsPlugin } from "./plugin.ts";
import { type Cue, play } from "./tones.ts";

/** What is older was missed: a laptop that wakes up stays quiet. */
const FRESH_MS = 60_000;
const CLAIMS = soundsPlugin.id("claims");
const CLAIMS_KEPT = 200;

/** What happened before the sounds were on in this page is no news in it. */
let since = Number.POSITIVE_INFINITY;
export const listenFrom = (at: number) => {
	since = at;
};

/** What this tab decided about already. */
const heard = new Set<string>();

/** Sounds `cue` for event `id` that happened at `at`, unless it is old or some tab has it. */
export async function hear(cue: Cue, id: string, at: number, volume: Volume): Promise<void> {
	const event = `${cue}:${id}`;
	if (heard.has(event)) return;
	heard.add(event);
	if (at < since || Date.now() - at > FRESH_MS) return;
	// A browser lets a page sound only once somebody pressed something in it: such a tab leaves the event to another.
	if (!navigator.userActivation.hasBeenActive) return;
	try {
		if (await claimed(event)) await play(cue, volume);
	} catch (error) {
		reportError("sounds: a tone was not played", error);
	}
}

/**
 * Takes `event` for this tab; `false` when another has it. The lock is what makes two tabs take turns; a page over plain
 * HTTP has none, and there two tabs may both sound.
 */
async function claimed(event: string): Promise<boolean> {
	const claim = () => {
		const claims = (localStorage.getItem(CLAIMS) ?? "").split("\n");
		if (claims.includes(event)) return false;
		localStorage.setItem(CLAIMS, [...claims, event].slice(-CLAIMS_KEPT).join("\n"));
		return true;
	};
	return navigator.locks === undefined ? claim() : navigator.locks.request(CLAIMS, claim);
}
