// The pages on the way to a preview, all in one look: the entry page and the refusals of `scripts/lab preview`
// (scripts/lab-parts/gate.mjs) and the plugin's own (`preview.ts`). They come before any sign-in, so each holds all it
// needs, its type too, and loads nothing. The lab runs this file as it is: import nothing here but Node's own.
import { createHash } from "node:crypto";

/** Inter as `ultimate.shell` has it, in this plugin's folder: a plugin reads no other's files. */
export const PREVIEW_FONT = "preview-inter.woff2";

type PreviewPage = {
	readonly lang: string;
	readonly title: string;
	/** HTML below the title. */
	readonly body: string;
	readonly script?: string;
	/** The bytes of `PREVIEW_FONT`. */
	readonly font: Buffer;
};

/** The page and the headers it needs: they allow what is in it and nothing else. */
export function previewPage({ lang, title, body, script = "", font }: PreviewPage) {
	const style = `@font-face { font-family: "Inter Variable"; font-weight: 100 900; src: url("data:font/woff2;base64,${font.toString("base64")}") format("woff2"); }${STYLE}`;
	const icon = `data:image/svg+xml,${encodeURIComponent(MARK)}`;
	return {
		body: `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${escaped(title)}</title><link rel="icon" href="${icon}"><style>${style}</style><main><div class="mark"><svg viewBox="0 0 32 32" aria-hidden="true">${LETTER}</svg>Ultimate</div><h1>${escaped(title)}</h1>${body}</main>${script && `<script>${script}</script>`}</html>`,
		headers: {
			"cache-control": "no-store",
			"referrer-policy": "no-referrer",
			"content-security-policy": `default-src 'none'; style-src ${hashOf(style)}; font-src data:; img-src data:; ${script && `script-src ${hashOf(script)}; connect-src 'self'; `}base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
		},
	};
}

const hashOf = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
const escaped = (text: string) => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);

const LETTER = `<path d="M9 8v10a7 7 0 0 0 14 0V8" fill="none" stroke="#b79cf0" stroke-width="3.2" stroke-linecap="round"/>`;
/** `ultimate.shell`'s mark.svg, for the browser's tab. In the page the U stands on a tile as in the sidebar. */
const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#17171c"/>${LETTER}</svg>`;

/** The colours are `ultimate.shell`'s look.css. */
const STYLE = `
:root {
	color-scheme: light dark;
	--background: light-dark(oklch(0.985 0.002 270), oklch(0.178 0.003 270));
	--card: light-dark(oklch(0.995 0.001 270), oklch(0.205 0.004 270));
	--foreground: light-dark(oklch(0.22 0.006 270), oklch(0.87 0.004 270));
	--muted: light-dark(oklch(0.5 0.012 270), oklch(0.64 0.01 270));
	--line: light-dark(oklch(0.9 0.005 270), oklch(0.275 0.005 270));
	--brand: light-dark(oklch(0.52 0.18 300), oklch(0.75 0.13 300));
	--error: light-dark(oklch(0.56 0.19 25), oklch(0.7 0.17 25));
	--button: light-dark(oklch(0.52 0.18 300), oklch(0.55 0.17 300));
	--button-hover: light-dark(oklch(0.48 0.18 300), oklch(0.52 0.17 300));
	--focus: light-dark(oklch(0.55 0.17 300), oklch(0.74 0.13 300));
}
body {
	display: grid;
	box-sizing: border-box;
	min-block-size: 100dvh;
	margin: 0;
	padding: 1rem;
	place-items: center;
	background: var(--background);
	color: var(--foreground);
	font: 0.875rem / 1.5rem "Inter Variable", ui-sans-serif, system-ui, sans-serif;
	-webkit-text-size-adjust: 100%;
}
main {
	box-sizing: border-box;
	inline-size: min(100%, 28rem);
	padding: 1.5rem;
	border: 1px solid var(--line);
	border-radius: 0.75rem;
	background: var(--card);
	overflow-wrap: anywhere;
}
.mark {
	display: flex;
	align-items: center;
	gap: 0.625rem;
	font-weight: 600;
}
.mark svg {
	inline-size: 2rem;
	block-size: 2rem;
	border-radius: 0.4375rem;
	background: color-mix(in oklab, var(--brand) 12%, transparent);
	box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--brand) 25%, transparent);
}
.mark path { stroke: var(--brand); }
h1 {
	margin: 1.25rem 0 0;
	font-size: 1.25rem;
	font-weight: 650;
	letter-spacing: -0.01em;
	line-height: 1.75rem;
	text-wrap: pretty;
}
p { margin: 0.5rem 0 0; }
.quiet { color: var(--muted); font-size: 0.8125rem; line-height: 1.25rem; }
.button {
	display: flex;
	box-sizing: border-box;
	inline-size: 100%;
	min-block-size: 2.75rem;
	margin: 1.25rem 0 0.75rem;
	padding: 0 1rem;
	align-items: center;
	justify-content: center;
	border: 0;
	border-radius: 0.5rem;
	background: var(--button);
	color: white;
	font: inherit;
	font-weight: 600;
	text-decoration: none;
	cursor: pointer;
}
.button:hover { background: var(--button-hover); }
.button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.button:disabled { opacity: 0.6; cursor: default; }
.failed { color: var(--error); }
.notes {
	margin-block-start: 1.25rem;
	padding-block-start: 0.75rem;
	border-block-start: 1px solid var(--line);
}`;
