// The installed web app (a home screen's, Chrome's app window): Ultimate's name, its U and its colours. Pi Roam's page
// head names its own manifest, icons and title; a head script points them at ours as the page is read, before the
// browser looks at any of them, and keeps the bar's colour ours when the theme changes. The manifest keeps Pi Roam's
// id, start and scope, so an app installed before stays the same app. The files are public, as Pi Roam's are: a home
// screen fetches them without the page's sign-in.
import { readFile } from "node:fs/promises";
import { pluginFile } from "@earendil-works/chord/plugins";
import type { HttpResponse } from "@earendil-works/pi-roam/v1/server";

const BASE = "/x/ultimate.shell/app";

/** The bar's colour: the one look's background (`look.css`, `--u-background`), by Pi Roam's colour it stands for. */
const COLORS: Readonly<Record<string, string>> = { "#fcfcfc": "#f9fafb", "#1b1b1b": "#111112" };

const MANIFEST = {
	name: "Ultimate",
	short_name: "Ultimate",
	description: "One lasting conversation for each of your projects, and the agents that do its work",
	id: "/",
	start_url: "/",
	scope: "/",
	display: "standalone",
	background_color: "#111112",
	theme_color: "#111112",
	icons: [
		{ src: `${BASE}/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
		{ src: `${BASE}/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
		{ src: `${BASE}/maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
	],
};

/** What the head names, ours in place of Pi Roam's: links by `rel`, metas by `name`. */
const LINKS = {
	manifest: `${BASE}/manifest.webmanifest`,
	icon: `${BASE}/mark.svg`,
	"apple-touch-icon": `${BASE}/apple-touch-icon.png`,
};

/**
 * Runs as the head is read, before its tags: it mends each tag already there and each that comes, and every later
 * change of a bar colour (Pi Roam's theme sets one of its own). Mending sets only what differs, so it never loops.
 */
export const HEAD_SCRIPT = `(() => {
	const links = ${JSON.stringify(LINKS)};
	const colors = ${JSON.stringify(COLORS)};
	const set = (element, name, value) => {
		if (value !== undefined && element.getAttribute(name) !== value) element.setAttribute(name, value);
	};
	const mend = (element) => {
		if (element.localName === "link") set(element, "href", links[element.rel]);
		else if (element.localName === "title") document.title = "Ultimate";
		else if (element.localName !== "meta") return;
		else if (element.name === "apple-mobile-web-app-title") set(element, "content", "Ultimate");
		else if (element.name === "theme-color") set(element, "content", colors[element.content]);
	};
	for (const element of document.head.children) mend(element);
	new MutationObserver((records) => {
		for (const record of records) {
			if (record.type === "attributes") mend(record.target);
			else for (const node of record.addedNodes) if (node.parentNode === document.head) mend(node);
		}
	}).observe(document.head, { childList: true, subtree: true, attributeFilter: ["content", "href"] });
})();`;

/** Bytes as Pi Roam serves its installable app's files: shown inline, kept as `cache` says. */
const bytes = (mime: string, cache: string, body: Buffer): HttpResponse => ({
	kind: "bytes",
	mime,
	size: body.length,
	inline: true,
	read: async (offset, length) => body.subarray(offset, offset + length),
	headers: { "Cache-Control": cache },
});

/** A file of this plugin, kept a day as Pi Roam's icons are; its URL changes with what it shows. */
const file = (path: string, mime: string) => ({
	public: true as const,
	handler: async () => bytes(mime, "public, max-age=86400", await readFile(pluginFile(path))),
});

/** The routes, public: Chrome fetches the manifest without credentials, iOS the touch icon on its own. */
export const APP_ROUTES = {
	[`GET ${BASE}/manifest.webmanifest`]: {
		public: true as const,
		handler: async () => bytes("application/manifest+json", "no-cache", Buffer.from(JSON.stringify(MANIFEST))),
	},
	[`GET ${BASE}/mark.svg`]: file("mark.svg", "image/svg+xml"),
	[`GET ${BASE}/icon-192.png`]: file("app/icon-192.png", "image/png"),
	[`GET ${BASE}/icon-512.png`]: file("app/icon-512.png", "image/png"),
	[`GET ${BASE}/maskable-512.png`]: file("app/maskable-512.png", "image/png"),
	[`GET ${BASE}/apple-touch-icon.png`]: file("app/apple-touch-icon.png", "image/png"),
};
