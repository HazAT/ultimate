// What `lab fuzz` has Bombadil hold the page to, and how it walks it. Bombadil bundles this file with `run.json` beside it,
// which `fuzz.mjs` writes for each run: the person's sign-in, whether they may prompt, and what only an owner may open or see.
// Properties named `walk…` guard the walk itself: their violation means the blocklist below let something through.
import { always, eventually, extract, now } from "@antithesishq/bombadil";
import { isAction } from "@antithesishq/bombadil/actions";
import { actions, registerCustomAction, weighted } from "@antithesishq/bombadil/browser";
import { back, clicks, forward, hovers, inputs, reload, scroll } from "@antithesishq/bombadil/browser/defaults/actions";
import run from "./run.json";

/** What the walk must never press: it ends the run's sign-in or server for good, or leaves the language the properties read. */
const BLOCKED = /sign.?out|sign-ins|language|restart/i;
const blocked = ({ accessibleName, textContent, href }) => [accessibleName, textContent, href].some((text) => typeof text === "string" && BLOCKED.test(text));
const short = (text) => text.replace(/\s+/g, " ").slice(0, 300);

const signedOut = extract((state) => state.document.querySelector(".pi-roam-signed-out") !== null);
const lang = extract((state) => state.document.documentElement.lang);
/** What the walk may do next: whether the focused element is one it must not press, and whether it may start a run. */
const walkable = extract((state) => {
	const { document, window } = state;
	const focused = document.activeElement;
	return {
		focusedBlocked: focused !== null && focused !== document.body && BLOCKED.test(`${focused.getAttribute("aria-label") ?? ""} ${focused.textContent ?? ""}`),
		canSend: document.querySelector("[data-composer-send]") !== null,
		sinceStart: Date.now() - Number(window.sessionStorage.getItem("lab-fuzz.started") ?? 0),
	};
});
/**
 * Raw envelope tags where messages show as text: their rows in a chat and the sidebar, and the tab's title. Not the
 * whole page: a system prompt shown as such names those tags.
 */
const envelopes = extract((state) => {
	const { document } = state;
	const said = [document.title, ...[...document.querySelectorAll("[data-transcript-user], [data-ultimate-row]")].map((each) => each.innerText)];
	return said.filter((text) => /<(sent|sender|mention|project_memory|branch)[\s>]/.test(text)).map(short);
});
/** Words of what only an owner sees (settings of the Pi, plugins, invite links) on the page. */
const ownerWords = extract((state) => {
	const text = state.document.body?.innerText ?? "";
	return run.ownerWords.filter((words) => text.includes(words));
});
const working = extract((state) => state.document.querySelectorAll("[data-working], [data-transcript-working]").length);
const consoleErrors = extract((state) =>
	state.console.filter(({ level }) => level === "error").map(({ args }) => short(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "))),
);
const uncaught = extract((state) => state.errors.uncaughtExceptions.map(({ text, remote_object }) => short(`${text} ${remote_object?.description?.split("\n")[0] ?? ""}`)));
/** Every request of the page that the server answered with a 5xx, the document's and those of scripts and uploads alike. */
const serverErrors = extract((state) => {
	const { performance } = state.window;
	return [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")]
		.filter((entry) => (entry.responseStatus ?? 0) >= 500)
		.map((entry) => `${entry.responseStatus} ${entry.name}`);
});

// A fresh browser has no sign-in: while the page is signed out, the one action puts the person's token where the page keeps
// it. The token stays in this closure: an action's arguments are printed.
const signIn = registerCustomAction("signIn", async (_document, window) => {
	window.localStorage.setItem(run.key, run.token);
	window.location.reload();
});
/** Prompts of the lab's scripted model that have a run, helpers or a branch really work for a while, and end. */
const PROMPTS = ["WORK please", "SLOW please", "STEPS 8 please", "HELPERS please", "ASK please", "START ok Fuzzed change"];
const prompt = registerCustomAction("prompt", async (document, window, text) => {
	const box = document.querySelector("[data-composer] [contenteditable=true], [data-composer] textarea");
	if (box === null) return;
	box.focus();
	document.execCommand("insertText", false, text);
	window.sessionStorage.setItem("lab-fuzz.started", String(Date.now()));
	await new Promise((resolve) => window.setTimeout(resolve, 300));
	document.querySelector("[data-composer-send]")?.click();
});
const visit = registerCustomAction("visit", async (_document, window, path) => {
	window.location.assign(path);
});

const walking = () => !signedOut.current;
const gate = actions(() => (signedOut.current ? [signIn()] : []));
const walk = weighted([
	[100, clicks.filter((action) => !(isAction(action, "Click") && blocked(action.Click.fingerprint)))],
	[60, inputs.when(() => !walkable.current.focusedBlocked)],
	[30, scroll],
	[20, hovers],
	[10, back],
	[2, forward],
	[2, reload],
]).when(walking);
// At most one started run in 90 s, and only while nothing shows as working, so that each is seen to end.
const startRuns = actions(() => {
	const { canSend, sinceStart } = walkable.current;
	return canSend && working.current === 0 && sinceStart > 90_000 ? PROMPTS.map((text) => prompt(text)) : [];
}).when(walking);
// A guest goes straight to the addresses only an owner may open.
const ownerAddresses = actions(() => (run.guest ? run.ownerOnly.map((path) => visit(path)) : [])).when(walking);

export const walkTheLab = weighted([
	[1, gate],
	[100, walk],
	[10, startRuns],
	[1, ownerAddresses],
]);

/** No raw envelope: what wraps a message for the agent never shows as its text. */
export const noRawEnvelope = always(() => envelopes.current.length === 0);
export const noConsoleErrors = always(() => signedOut.current || consoleErrors.current.length === 0);
export const noUncaughtExceptions = always(() => uncaught.current.length === 0);
export const noServerErrors = always(() => serverErrors.current.length === 0);
/** Nothing only an owner sees shows for a guest. */
export const nothingOwnerOnly = always(() => !run.guest || ownerWords.current.length === 0);
/** A working mark is gone again within three minutes: the longest a started run works (HELPERS) is two. */
export const workingEnds = always(now(() => working.current > 0).implies(eventually(() => working.current === 0).within(180, "seconds")));

/** Once signed in, the walk stays so: else the blocklist let a sign-out through. */
export const walkStaysSignedIn = always(now(() => !signedOut.current).implies(always(() => !signedOut.current)));
export const walkStaysInEnglish = always(() => signedOut.current || lang.current === "" || lang.current.startsWith("en"));
