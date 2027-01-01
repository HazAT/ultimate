// People's pages, side by side in one headless browser: steps in plain words, pictures once the page is quiet, and every
// error the console, the network and the Pi's server reported meanwhile.
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { ORIGIN, ownerToken } from "../owner.mjs";
import { fault } from "./faults.mjs";
import { newSession } from "./world.mjs";
import { PEOPLE, stateOf } from "./people.mjs";

/** `phone` is what a page gets on a real one, 1080 pixels wide at 3 per CSS pixel, between the browser's bars and without the keyboard. */
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 360, height: 614 } };
export const THEMES = ["light", "dark"];
const STEP_MS = 20_000;

/** What `size` means, a name or `<width>x<height>` in CSS pixels: narrower than 768 it is a phone, with touch and its density. */
export function sizeOf(size) {
	const [, width, height] = /^(\d{2,4})x(\d{2,4})$/.exec(size) ?? [];
	const found = Object.hasOwn(SIZES, size) ? SIZES[size] : width && { width: Number(width), height: Number(height) };
	if (!found) throw new Error(`no size ${size}: ${Object.keys(SIZES).join(", ")}, or <width>x<height> such as 412x700`);
	return { viewport: found, phone: found.width < 768 };
}

/** The places that are made when somebody asks for them first. */
const MADE = {
	busy: async (lab) => (await import("./busy.mjs")).withBusy(lab),
	prints: async (lab) => (await import("./prints.mjs")).withPrints(lab),
};
export async function makePlace(lab, place) {
	if (!Object.hasOwn(MADE, place)) return;
	if (lab.fresh) throw new Error(`a lab made with --fresh has no place ${place}`);
	await MADE[place](lab);
}

/** The address `place` means: a path, or a name `lab up` printed (`home`, `project`, `chat`, `ultimate`), or one of `MADE`, made now if it isn't there. */
export async function addressOf(lab, place) {
	if (place.startsWith("/")) return place;
	await makePlace(lab, place);
	if (Object.hasOwn(lab.places, place)) return lab.places[place];
	throw new Error(`no place ${place}: a path, "new", ${Object.keys(MADE).join(", ")}, or ${Object.keys(lab.places).join(", ")}`);
}

/** Reads what the server's log says from now on; `errors()` are the lines it wrote as errors. */
export function serverErrors(lab) {
	const file = join(lab.dir, "server.log");
	const from = existsSync(file) ? statSync(file).size : 0;
	return () => {
		return readFileSync(file)
			.subarray(from)
			.toString()
			.split(/\n(?!error: {2,})/) // An error's stack belongs to its first line.
			// Pi Roam after 1.12 logs the second at every session that ends while its Session Info is followed: no error.
			// A session on an SSH machine logs the third whenever its folder is read anew, also long after the flow that
			// made it, so in any later one: Pi Roam's own (upstream/README.md, "Seen, not explained").
			.filter((line) => line.startsWith("error: ") && !line.includes('"pi.debug.followed-tasks","error":"Error: session closed') && !line.includes("this context carries no worker host"))
			.map((text) => ({ from: "server", text: text.slice(7).replaceAll("\nerror: ", "\n").slice(0, 600) }));
	};
}

/** What a step's target means: a CSS selector (`[…`, `#…`, `.…`), else a control of that name, a field, or a text. */
function target(page, text) {
	const found = /^[[#.]/.test(text)
		? page.locator(text)
		: page
				.getByRole("button", { name: text, exact: true })
				.or(page.getByRole("link", { name: text, exact: true }))
				.or(page.getByRole("menuitem", { name: text, exact: true }))
				.or(page.getByLabel(text, { exact: true }))
				.or(page.getByPlaceholder(text, { exact: true }))
				.or(page.locator(`[aria-placeholder*=${JSON.stringify(text)}]`))
				.or(page.getByText(text));
	return found.filter({ visible: true }).first();
}

const COMPOSER = "[data-composer] [contenteditable=true], [data-composer] textarea";
const SEND = "[data-composer-send]";

/**
 * Sends `text` with chat mode `chat`: whoever opens a session while somebody else is there starts in chat mode, where a
 * message goes to the people only. Without anybody else who may write, there is no switch and it goes to the agent.
 */
async function send(page, text, chat) {
	await page.locator(COMPOSER).filter({ visible: true }).first().click();
	await page.keyboard.insertText(text);
	// Enabled only once the page knows the mode.
	const button = page.locator(SEND).filter({ visible: true }).first();
	await button.and(page.locator(":enabled:not([aria-disabled=true])")).waitFor();
	// No switch: nobody else may write here, or the page hasn't decided yet.
	if (!(await page.locator("[data-composer-chat-mode]").isVisible())) await quiet(page);
	const other = page.locator(`[data-composer-chat-mode=${chat === "on" ? "off" : "on"}]`);
	if (await other.isVisible()) await other.click();
	const now = page.locator(`[data-composer-chat-mode=${chat}]`);
	if (chat === "on") await now.waitFor();
	else await other.waitFor({ state: "hidden" });
	await button.click();
}

/** Fails unless `text` is absent from a page that is drawn and quiet: anything else proves nothing. */
async function absent(page, text) {
	if (!(await quiet(page))) throw new Error("the page kept changing, so its absence proves nothing");
	if (await blank(page)) throw new Error("the page is blank, which proves nothing");
	if (await target(page, text).isVisible()) throw new Error("it is visible");
}

/**
 * The box of `element` in CSS pixels, and what in it is wider than its place: cut off without "…", past the edge of the window or of a
 * box with a border or colour of its own, or a word broken in the middle. Code, tables and tabs may scroll sideways, and an address or a
 * path may break anywhere. Runs in the page.
 */
function boxOf(element) {
	const SLACK = 1; // Rounding.
	const SIDEWAYS = "pre, code, table, textarea, [role=tablist], :has(> :is(pre, code, table, [role=tablist])), :has([data-ultimate-tab]):not(:has([data-composer]))";
	const round = (value) => Math.round(value * 10) / 10;
	const wordsOf = (node) => (node.innerText || node.data || node.getAttribute?.("aria-label") || node.localName).trim().replace(/\s+/g, " ").slice(0, 60);
	const drawn = (style) => ["Left", "Right"].some((side) => style[`border${side}Width`] !== "0px" && style[`border${side}Style`] !== "none") || !/^(transparent|rgba\(.*, 0\))$/.test(style.backgroundColor);
	/** What the box `rect` of something in `from` sticks out of. */
	const fault = (rect, from) => {
		let { left, right } = rect;
		let floats = false; // Placed by itself, not in the flow.
		for (let at = from; at !== null && at !== document.documentElement; at = at.parentElement) {
			const style = getComputedStyle(at);
			const place = at.getBoundingClientRect();
			// Drawn for screen readers only.
			if (place.width <= 1 || place.height <= 1) return undefined;
			// Wrapped out of sight, as what a short line leaves out.
			if (/hidden|clip/.test(style.overflowY) && (rect.top >= place.bottom - SLACK || rect.bottom <= place.top + SLACK)) return undefined;
			const over = Math.max(place.left - left, right - place.right);
			const by = `${round(over)}px`;
			if (style.display !== "inline" && style.display !== "contents") {
				if (style.overflowX === "auto" || style.overflowX === "scroll") {
					// CSS makes whatever scrolls down scroll sideways too: meant so only where lines, columns or tabs stand.
					if (over > SLACK && !at.matches(SIDEWAYS)) return `past the edge of "${wordsOf(at)}" by ${by}, which scrolls sideways`;
					({ left, right } = place);
				} else if (style.overflowX !== "visible") {
					if (over > SLACK && style.textOverflow !== "ellipsis") return `cut off by ${by} in "${wordsOf(at)}"`;
					left = Math.max(left, place.left);
					right = Math.min(right, place.right);
				} else if (over > SLACK && !floats && drawn(style)) return `past the edge of "${wordsOf(at)}" by ${by}`;
			}
			if (style.position === "absolute" || style.position === "fixed") floats = true;
			if (style.position === "fixed") break;
		}
		const over = Math.max(-left, right - innerWidth);
		return over > SLACK ? `past the window's edge by ${round(over)}px` : undefined;
	};
	const tooWide = [];
	const lines = (range) => new Set([...range.getClientRects()].filter(({ width }) => width > 0).map(({ top }) => Math.round(top))).size;
	/** The words of `text` that stand on two lines, where nobody would part them. */
	const broken = (text) => {
		const range = document.createRange();
		range.selectNodeContents(text);
		if (lines(range) < 2 || getComputedStyle(text.parentElement).hyphens === "auto") return [];
		return [...text.data.matchAll(/\S+/g)].filter(([word]) => word.length <= 24).flatMap(({ 0: chunk, index }) =>
			[...chunk.matchAll(/[\p{L}\p{N}]{2,}/gu)].filter(({ 0: word, index: at }) => {
				range.setStart(text, index + at);
				range.setEnd(text, index + at + word.length);
				return lines(range) > 1;
			}).map(([word]) => word));
	};
	const look = (rect, node, from) => {
		if (rect.width === 0 || rect.height === 0 || !(node.nodeType === Node.TEXT_NODE ? from : node).checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
		const why = fault(rect, from);
		if (why !== undefined) tooWide.push(`"${wordsOf(node)}" is ${why}`);
		for (const word of node.nodeType === Node.TEXT_NODE ? broken(node) : []) tooWide.push(`"${word}" is broken in the middle`);
	};
	const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
	for (let node = element; node !== null; node = walker.nextNode()) {
		if (node.nodeType === Node.TEXT_NODE) {
			if (node.data.trim() === "") continue;
			const range = document.createRange();
			range.selectNodeContents(node);
			look(range.getBoundingClientRect(), node, node.parentElement);
		} else if (node === element || node.matches("img, svg, video, canvas, input, textarea, button, table")) look(node.getBoundingClientRect(), node, node.parentElement);
	}
	const { x, y, width, height } = element.getBoundingClientRect();
	const { fontSize, lineHeight } = getComputedStyle(element);
	return {
		text: wordsOf(element),
		x: round(x), y: round(y), width: round(width), height: round(height),
		content: { width: element.scrollWidth, height: element.scrollHeight },
		window: { width: innerWidth, height: innerHeight },
		fontSize, lineHeight,
		tooWide: [...new Set(tooWide)].slice(0, 10),
	};
}

/** `boxOf` what `text` names, else the whole page, once the page is quiet. */
async function measured(page, text) {
	const still = await quiet(page);
	const box = await (text === "" ? page.locator("body") : target(page, text)).evaluate(boxOf);
	return { ...box, ...(!still && { stillChanging: true }) };
}

/** The steps: each `<word> <rest>`. `lab help look` prints `about`. */
export const STEPS = {
	click: { about: "click <name, text or selector>", run: ({ page }, rest) => target(page, rest).click() },
	double: { about: "double <name, text or selector>: a double click", run: ({ page }, rest) => target(page, rest).dblclick() },
	hover: { about: "hover <name, text or selector>", run: ({ page }, rest) => target(page, rest).hover() },
	scroll: {
		about: "scroll <pixels>: down what stands in the middle of the page, up with a minus",
		run: async ({ page }, rest) => {
			if (!/^-?\d+$/.test(rest)) throw new Error("scroll takes a number of pixels");
			// Not by the mouse's wheel: over a run's line that doesn't reach the chat.
			await page.evaluate((by) => {
				let at = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
				while (at !== null && !(at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY))) at = at.parentElement;
				if (at === null) throw new Error("nothing scrolls there");
				// A chat at its end goes back there unless a reader's own gesture moved it.
				at.dispatchEvent(new WheelEvent("wheel", { deltaY: by, bubbles: true }));
				at.scrollBy(0, by);
			}, Number(rest));
			await quiet(page);
		},
	},
	grab: {
		about: "grab <…>: presses the mouse on it and starts to drag; `over` moves it, `drop` lets go",
		run: async ({ page }, rest) => {
			await target(page, rest).hover();
			await page.mouse.down();
		},
	},
	over: {
		about: "over <…>: moves what is grabbed over its middle, or `over <…> top` near its top edge",
		run: async ({ page }, rest) => {
			const [, name, edge] = /^(.*?)(?:\s+(top|bottom))?$/.exec(rest);
			const box = await target(page, name).boundingBox();
			if (box === null) throw new Error(`${name} has no box to drag over`);
			const y = edge === "top" ? box.y + 3 : edge === "bottom" ? box.y + box.height - 3 : box.y + box.height / 2;
			await page.mouse.move(box.x + box.width / 2, y, { steps: 8 });
			// The browser's drag takes moves a while after it began: one more, so that the place is told it is over it.
			await page.waitForTimeout(100);
			await page.mouse.move(box.x + box.width / 2 + 1, y);
		},
	},
	drop: { about: "drop: lets go of what is grabbed", run: ({ page }) => page.mouse.up().then(() => quiet(page)) },
	menu: { about: "menu <…>: a right click", run: ({ page }, rest) => target(page, rest).click({ button: "right" }) },
	type: { about: "type <text>: into what has the focus", run: ({ page }, rest) => page.keyboard.type(rest) },
	press: { about: "press <key>, e.g. Enter, Escape, Control+k", run: ({ page }, rest) => page.keyboard.press(rest) },
	prompt: { about: "prompt <text>: writes it into the message box and sends it to the agent", run: ({ page }, rest) => send(page, rest, "off") },
	paste: {
		about: "paste <file>: pastes that file of this machine into the message box, as a person who copied it",
		run: async ({ page }, rest) => {
			const box = page.locator(COMPOSER).filter({ visible: true }).first();
			await box.focus();
			await box.evaluate((at, { name, data }) => {
				const clipboardData = new DataTransfer();
				clipboardData.items.add(new File([Uint8Array.fromBase64(data)], name));
				at.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
			}, { name: basename(rest), data: readFileSync(rest).toString("base64") });
		},
	},
	say: { about: "say <text>: sends it to the people in the session, not to the agent", run: ({ page }, rest) => send(page, rest, "on") },
	wait: { about: "wait <name, text or selector>: until it is visible", run: ({ page }, rest) => target(page, rest).waitFor() },
	gone: {
		about: "gone <…>: until it is not visible any more, and stays so once the page is quiet",
		run: async ({ page }, rest) => {
			await target(page, rest).waitFor({ state: "hidden" });
			await absent(page, rest);
		},
	},
	never: { about: "never <…>: fails if it is visible once the page is quiet", run: ({ page }, rest) => absent(page, rest) },
	open: { about: "open <path or place>", run: async ({ page, lab }, rest) => page.goto(ORIGIN + (await addressOf(lab, rest))).then(() => quiet(page)) },
	reload: { about: "reload", run: ({ page }) => page.reload().then(() => quiet(page)) },
	measure: {
		about: "measure [<…>]: its box, text size and what in it is too wide go into \"measured\"; without a name, the whole page's",
		run: async ({ page, note }, rest) => note({ of: rest || "the page", ...(await measured(page, rest)) }),
	},
	fits: {
		about: "fits [<…>]: fails if anything in it is wider than its place: cut off without \"…\", past the edge of its box or the window, or a word broken in the middle",
		run: async ({ page }, rest) => {
			const { tooWide } = await measured(page, rest);
			if (tooWide.length > 0) throw new Error(tooWide.join("; "));
		},
	},
	shot: { about: "shot <name>: a picture now", run: ({ shoot }, rest) => shoot(rest) },
	cut: { about: "cut: the page's connection breaks", run: ({ line }) => line.cut() },
	back: { about: "back: the connection works again", run: ({ line }) => line.back() },
	fault: { about: "fault <kill-server|start-server|kill-worker <session>>", once: true, run: ({ lab }, rest) => fault(lab, ...rest.split(/\s+/)) },
};

/**
 * Until nothing in the page changed for 300 ms, nothing says it is loading and no transition runs, at most 6 s: a page that
 * streams never is quiet. An animation driven by scrolling always counts as running, so only those of time are asked.
 */
const quiet = (page) =>
	page.evaluate(async () => {
		await document.fonts.ready;
		const moves = () =>
			document.querySelector("[role=progressbar][aria-busy=true]") !== null ||
			document.getAnimations().some((each) => each.timeline === document.timeline && each.playState === "running" && each.effect?.getComputedTiming().iterations !== Infinity);
		return new Promise((resolve) => {
			let timer;
			const done = (is) => {
				seen.disconnect();
				clearTimeout(timer);
				clearTimeout(end);
				resolve(is);
			};
			const again = () => {
				clearTimeout(timer);
				timer = setTimeout(() => (moves() || document.body.innerText.trim() === "" ? again() : done(true)), 300);
			};
			const seen = new MutationObserver(again);
			const end = setTimeout(() => done(false), 6000);
			seen.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
			again();
		});
	});

const blank = (page) => page.evaluate(() => document.body.innerText.trim() === "");

/** A page's WebSocket and network, to break and mend: Chromium's offline switch leaves an open socket alone. */
async function lineOf(context) {
	const open = new Set();
	let broken = false;
	await context.routeWebSocket(/.*/, (socket) => {
		if (broken) return socket.close({ code: 1001 });
		socket.connectToServer();
		open.add(socket);
	});
	return {
		cut: async () => {
			broken = true;
			await context.setOffline(true);
			for (const socket of open) await socket.close({ code: 1001 });
			open.clear();
		},
		back: async () => {
			broken = false;
			await context.setOffline(false);
		},
	};
}

/**
 * Opens `place` for `people` at once. `folder` gets the pictures and, with `video`, each person's recording. `run(step)`
 * runs one step: `Viewer: wait Hello` on that person's page, without a name on everyone's.
 * `size` is a name or `<width>x<height>`, `lang` the browser's language, which numbers, prices and dates follow too.
 * `signInOf(person)` is the file with that person's sign-in, for somebody who isn't one of the lab's people.
 */
export async function openScene(browser, lab, { people = ["Owner"], place = "home", size = "desktop", theme = "light", lang = "en-US", folder, video = false, lines = false, signInOf = stateOf }) {
	const { viewport, phone } = sizeOf(size);
	const errors = [];
	const pictures = [];
	const measures = [];
	const pages = new Map();
	const label = (person) => [person, size, theme, ...(lang === "en-US" ? [] : [lang])].join("-").toLowerCase().replace(/[^\w-]+/g, "-");
	const path = place === "new" ? `/at/w/${await newSession(lab)}` : await addressOf(lab, place);
	/** Every context opened, so that a failed start closes those before it. */
	const contexts = [];
	// The owner may have signed out in the lab since: the cached sign-in is renewed before a page opens with it.
	if (people.includes("Owner") && signInOf("Owner") === stateOf("Owner")) await ownerToken(browser);
	try {
		for (const person of people) {
			const context = await browser.newContext({
				storageState: signInOf(person),
				viewport,
				colorScheme: theme,
				locale: lang,
				hasTouch: phone,
				isMobile: phone,
				deviceScaleFactor: phone ? 3 : 1,
				...(video && { recordVideo: { dir: folder, size: viewport } }),
			});
			contexts.push(context);
			const line = lines ? await lineOf(context) : undefined;
			const page = await context.newPage();
			page.setDefaultTimeout(STEP_MS);
			const report = (from, text) => errors.push({ from, person, text: text.slice(0, 600) });
			// Errors, and the warnings Pi Roam's `reportWarning` writes (`<time> warning: …`), on which its own page tests fail too.
			const counts = (message) => message.type() === "error" || (message.type() === "warning" && /^\S+ warning: /.test(message.text()));
			page.on("console", (message) => counts(message) && report("console", `${message.text()} (${message.location().url})`));
			page.on("pageerror", (error) => report("page", String(error.stack ?? error)));
			// What the page itself gave up, by leaving or closing, is no failure.
			page.on("requestfailed", (request) => request.failure()?.errorText !== "net::ERR_ABORTED" && report("network", `${request.failure()?.errorText} ${request.url()}`));
			page.on("response", (response) => response.status() >= 400 && report("network", `${response.status()} ${response.url()}`));
			const shoot = async (name) => {
				const still = await quiet(page);
				if (await blank(page)) report("page", "the page is blank");
				// Pi Roam's document never scrolls, only its parts do.
				const past = await page.evaluate(({ scrollWidth, scrollHeight, clientWidth, clientHeight } = document.documentElement) => (scrollWidth > clientWidth || scrollHeight > clientHeight ? `${scrollWidth}x${scrollHeight} in ${clientWidth}x${clientHeight}` : undefined));
				if (past !== undefined) report("page", `the document is larger than the window: ${past}`);
				const stem = join(folder, `${name === undefined ? "" : `${name}-`}${label(person)}`);
				let file = `${stem}.png`;
				for (let at = 2; existsSync(file); at++) file = `${stem}-${at}.png`;
				await page.screenshot({ path: file });
				pictures.push({ file, person, size, theme, name, ...(!still && { stillChanging: true }) });
			};
			const note = (found) => measures.push({ person, size, theme, lang, ...found });
			pages.set(person, { lab, page, line, shoot, note, context });
			await page.goto(ORIGIN + path);
			// Steps start on a page that has loaded, so a fault strikes when asked, not in the middle of the start.
			await quiet(page);
		}
	} catch (error) {
		for (const context of contexts) await context.close();
		throw error;
	}
	const run = async (text) => {
		const named = new RegExp(`^(${PEOPLE.join("|")}):\\s*`, "i").exec(text);
		const who = named === null ? undefined : [...pages.keys()].find((person) => person.toLowerCase() === named[1].toLowerCase());
		if (named !== null && who === undefined) throw new Error(`${text}: ${named[1]} is not on this page (--as ${people.join(",")})`);
		const [, word, rest] = /^(\S+)\s*([\s\S]*)$/.exec(text.slice(named?.[0].length ?? 0)) ?? [];
		if (!Object.hasOwn(STEPS, word)) throw new Error(`no step "${word}": ${Object.keys(STEPS).join(", ")}`);
		const on = who !== undefined ? [who] : STEPS[word].once ? [people[0]] : people;
		await Promise.all(
			on.map(async (person) => {
				try {
					await STEPS[word].run(pages.get(person), rest);
				} catch (error) {
					throw new Error(`${person} (${size}, ${theme}), step "${text}": ${String(error.message).split("\n")[0]}`);
				}
			}),
		);
	};
	const close = async () => {
		const videos = [];
		for (const [person, { page, context }] of pages) {
			const recording = page.video();
			await context.close();
			if (recording !== null) {
				const file = join(folder, `${label(person)}.webm`);
				await recording.saveAs(file);
				await recording.delete();
				videos.push(file);
			}
		}
		return videos;
	};
	return { errors, pictures, measured: measures, path, page: (person) => pages.get(person).page, shoot: (name) => Promise.all([...pages.values()].map((each) => each.shoot(name))), run, close };
}

/** Parts `errors` by the words in `expected`: those no words match, and how many some did. */
export function sorted(errors, expected) {
	const matches = ({ text }) => expected.find((words) => text.includes(words));
	return {
		errors: errors.filter((each) => matches(each) === undefined),
		expectedSeen: errors.filter((each) => matches(each) !== undefined).length,
	};
}

/** The longest side of a sheet, in pixels: about what a model still reads without scaling it down. */
const SHEET = 1560;

/** One picture of all `pictures` with their names, each as large as lets all of them fit. */
export async function contactSheet(browser, pictures, file) {
	const gap = 12;
	const caption = 24;
	const rowsAt = (height) => {
		const rows = [];
		let left = 0;
		for (const picture of pictures) {
			const width = Math.round((sizeOf(picture.size).viewport.width * height) / sizeOf(picture.size).viewport.height);
			if (rows.length === 0 || left < width + gap) {
				rows.push([]);
				left = SHEET - gap;
			}
			rows.at(-1).push({ ...picture, width });
			left -= width + gap;
		}
		return rows;
	};
	let height = 640;
	while (rowsAt(height).length * (height + caption + gap) + gap > SHEET) height -= 10;
	const rows = rowsAt(height);
	const cell = ({ file: picture, person, size, theme, name, width }) =>
		`<figure style="width:${width}px"><figcaption>${[name, person, size, theme].filter(Boolean).join(" · ").replace(/</g, "&lt;")}</figcaption><img height="${height}" width="${width}" src="data:image/png;base64,${readFileSync(picture).toString("base64")}"></figure>`;
	const page = await browser.newPage({
		viewport: {
			width: gap + Math.max(...rows.map((row) => row.reduce((sum, { width }) => sum + width + gap, 0))),
			height: gap + rows.length * (height + caption + gap),
		},
	});
	await page.setContent(
		`<style>body{margin:${gap}px;background:#777;font:600 15px/${caption}px sans-serif;color:#fff}div{display:flex;gap:${gap}px;margin-bottom:${gap}px}figure{margin:0}img{display:block}figcaption{height:${caption}px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}</style>${rows.map((row) => `<div>${row.map(cell).join("")}</div>`).join("")}`,
	);
	await page.screenshot({ path: file });
	await page.close();
	return file;
}
