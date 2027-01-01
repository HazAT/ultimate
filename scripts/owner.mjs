// A Pi's owner, headless: a cached sign-in (a fresh owner link only once it stopped working) and a Chord link
// signed in with it. ROAM_PI, ROAM_ORIGIN and ROAM_SOURCE choose the Pi; each Pi has its own cached state. A lab's Pi is
// chosen by ROAM_DIR, its directory, with ROAM_CACHE beside it (`lab run` sets them).

import { execFile } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	LINK_PROTOCOL,
	SIGN_IN_STORAGE,
	TOKEN_PROTOCOL,
	webSocketLink,
} from "@earendil-works/pi-roam/v1";
import { roamSource } from "./named-pi.mjs";

const HOME = homedir();
export const PI = process.env.ROAM_PI ?? "ultimate";
export const ORIGIN = process.env.ROAM_ORIGIN ?? "http://127.0.0.1:39225";
export const CACHE = process.env.ROAM_CACHE ?? join(HOME, ".cache", "ultimate-roam");
export const STATE = join(CACHE, PI === "ultimate" ? "owner-state.json" : `owner-state-${PI}.json`);
const WHICH = process.env.ROAM_DIR === undefined ? ["--pi", PI] : ["--dir", process.env.ROAM_DIR];
const PI_ROAM_BIN = join(roamSource(), "apps/roam/src/bin.ts");
export const CHROMIUM = process.env.ROAM_CHROMIUM ?? "/usr/bin/chromium";

const log = (line) => console.error(`roam: ${line}`);

/** The sign-in token in the storage state `file`, none without one. */
export async function tokenIn(file = STATE) {
	try {
		const state = JSON.parse(await readFile(file, "utf8"));
		const origin = state.origins.find((entry) => entry.origin === ORIGIN);
		return origin?.localStorage.find((entry) => entry.name === SIGN_IN_STORAGE)?.value;
	} catch {
		return undefined;
	}
}

/** Whether the server still takes `token`: what the page asks before it reconnects (401 once it doesn't). */
export async function stillSignedIn(token, origin = ORIGIN) {
	const response = await fetch(`${origin}/_pi-roam/signed-in`, { headers: { authorization: `Bearer ${token}` } });
	return response.status !== 401;
}

/** A fresh owner link from `pi-roam`, kept in memory only: it is never printed. */
export async function ownerLink() {
	const { stdout } = await promisify(execFile)(
		process.execPath,
		["--conditions=source", "--disable-warning=ExperimentalWarning", PI_ROAM_BIN, ...WHICH],
		{ timeout: 60_000 },
	);
	const link = /https?:\/\/\S+/.exec(stdout)?.[0];
	if (link === undefined) throw new Error("pi-roam printed no owner link");
	return link;
}

/**
 * Keeps `page`'s sign-in in `file` (0600), and nothing else the page stored, so that every later page starts the same.
 */
export async function keepSignIn(page, file) {
	const state = await page.context().storageState();
	for (const origin of state.origins) origin.localStorage = origin.localStorage.filter(({ name }) => name === SIGN_IN_STORAGE);
	await writeFile(file, JSON.stringify(state), { mode: 0o600 });
	await chmod(file, 0o600);
}

/** Signs in as the owner with a fresh owner link and caches the browser's storage state (0600); its token. */
async function signIn(browser) {
	log("cached sign-in missing or refused: making a fresh owner link");
	const page = await browser.newPage();
	await page.goto(await ownerLink()).catch(() => {
		throw new Error("the sign-in page did not open"); // Playwright's own error names the link.
	});
	const token = await page
		.waitForFunction((key) => localStorage.getItem(key), SIGN_IN_STORAGE, { timeout: 30_000 })
		.then((handle) => handle.jsonValue());
	await mkdir(CACHE, { recursive: true, mode: 0o700 });
	await keepSignIn(page, STATE);
	await page.close();
	return token;
}

/** A Chord client signed in with `token`: the page's own link to the server. `onClosed` hears that the link broke. */
export async function connect(token, onClosed) {
	const socket = new WebSocket(`${ORIGIN.replace(/^http/, "ws")}/chord`, [LINK_PROTOCOL, `${TOKEN_PROTOCOL}${token}`]);
	if (onClosed !== undefined) socket.addEventListener("close", onClosed, { once: true });
	const host = createHost({ onError: (error) => log(`client: ${error?.message ?? error}`) });
	host.connect(webSocketLink(socket), { principal: { kind: "server" } }, context);
	await host.load([], context);
	return host;
}

/** A sign-in under way in this process: pages opened side by side share it rather than each writing the cache. */
let signingIn;

/**
 * The owner's token: the cached one while the server takes it, else a fresh sign-in, in `browser` or one of its own. Once the owner
 * signed out in the lab, the cached one is refused: everything that uses it asks here first.
 */
export async function ownerToken(browser) {
	const token = await tokenIn();
	if (token !== undefined && (await stillSignedIn(token))) return token;
	signingIn ??= (browser === undefined ? signInAlone() : signIn(browser)).finally(() => {
		signingIn = undefined;
	});
	return signingIn;
}

async function signInAlone() {
	const { chromium } = await import("playwright-core");
	const browser = await chromium.launch({ executablePath: CHROMIUM, headless: true });
	try {
		return await signIn(browser);
	} finally {
		await browser.close();
	}
}
