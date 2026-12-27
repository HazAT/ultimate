// The terminal's screen on the page: xterm.js, set up once somebody opens a terminal.
import { xterm } from "./vendor/xterm.js";

type Disposable = { dispose(): void };
type Line = { readonly isWrapped: boolean; translateToString(trimRight?: boolean): string };
/** What this plugin uses of xterm.js. */
export type Screen = {
	readonly cols: number;
	readonly rows: number;
	readonly modes: { readonly applicationCursorKeysMode: boolean };
	readonly buffer: {
		readonly active: { readonly length: number; getLine(at: number): Line | undefined };
	};
	readonly textarea: HTMLTextAreaElement | undefined;
	readonly options: { theme: object };
	open(parent: HTMLElement): void;
	loadAddon(addon: object): void;
	write(data: Uint8Array, done?: () => void): void;
	reset(): void;
	focus(): void;
	hasSelection(): boolean;
	attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean): void;
	onData(listener: (keys: string) => void): Disposable;
	onResize(listener: () => void): Disposable;
	dispose(): void;
};
type Loaded = {
	readonly Terminal: new (options: object) => Screen;
	readonly FitAddon: new () => { fit(): void };
};

let loaded: Loaded | undefined;

/** The colour that `value` paints, as #rrggbb: xterm.js reads no other kind of ours. */
function hexOf(value: string, brush: CanvasRenderingContext2D): string {
	brush.fillStyle = value;
	brush.fillRect(0, 0, 1, 1);
	const [r, g, b] = brush.getImageData(0, 0, 1, 1).data;
	return `#${[r!, g!, b!].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
}

/** The page's colours, read where the terminal stands. */
function themeOf(host: HTMLElement): Record<string, string> {
	const canvas = document.createElement("canvas");
	canvas.width = 1;
	canvas.height = 1;
	const brush = canvas.getContext("2d", { willReadFrequently: true })!;
	const probe = document.createElement("span");
	host.append(probe);
	const colour = (token: string) => {
		probe.style.color = `var(--semantic-color-text-${token})`;
		return hexOf(getComputedStyle(probe).color, brush);
	};
	const style = getComputedStyle(host);
	const background = hexOf(style.backgroundColor, brush);
	const link = colour("link");
	const theme = {
		background,
		foreground: colour("primary"),
		cursor: link,
		cursorAccent: background,
		selectionBackground: `${link}59`,
		red: colour("negative"),
		brightRed: colour("negative"),
		green: colour("positive"),
		brightGreen: colour("positive"),
		yellow: colour("warning"),
		brightYellow: colour("warning"),
		magenta: link,
		brightMagenta: link,
		black: background,
		brightBlack: colour("secondary"),
		white: colour("primary"),
		brightWhite: colour("primary"),
	};
	probe.remove();
	return theme;
}

/** Opens a screen in `host`, in its font and colours, and keeps it as large as `host`. */
export async function openScreen(host: HTMLElement, signal: AbortSignal): Promise<Screen> {
	loaded ??= xterm() as Loaded;
	const { Terminal, FitAddon } = loaded;
	const { fontFamily, fontSize } = getComputedStyle(host);
	// Measured in the fallback's width, every column would be off.
	// biome-ignore lint/plugin/silent-catch: a font that doesn't load leaves the fallback's width, which is all it costs.
	await document.fonts.load(`${fontSize} ${fontFamily}`).catch(() => {});
	signal.throwIfAborted();
	const screen = new Terminal({
		cursorBlink: !matchMedia("(prefers-reduced-motion: reduce)").matches,
		fontFamily,
		fontSize: Number.parseFloat(fontSize),
		lineHeight: 1.2,
		minimumContrastRatio: 4.5,
		scrollback: 5000,
		theme: themeOf(host),
	});
	const fit = new FitAddon();
	screen.loadAddon(fit);
	screen.open(host);
	fit.fit();
	const observer = new ResizeObserver(() => host.clientWidth > 0 && fit.fit());
	observer.observe(host);
	const scheme = matchMedia("(prefers-color-scheme: dark)");
	const repaint = () => {
		screen.options.theme = themeOf(host);
	};
	scheme.addEventListener("change", repaint, { signal });
	const chosen = new MutationObserver(repaint);
	chosen.observe(document.documentElement, { attributes: true, attributeFilter: ["data-color-scheme"] });
	signal.addEventListener(
		"abort",
		() => {
			observer.disconnect();
			chosen.disconnect();
			screen.dispose();
		},
		{ once: true },
	);
	return screen;
}

/** How many lines back a link is looked for. */
const LOOKED = 200;

/** The last web address that the terminal shows, also over several lines: on a phone nothing in it can be pressed. */
export function linkIn({ buffer: { active } }: Screen): string | undefined {
	let text = "";
	for (let at = Math.max(0, active.length - LOOKED); at < active.length; at++) {
		const line = active.getLine(at);
		if (line !== undefined) text += `${line.isWrapped ? "" : "\n"}${line.translateToString(true)}`;
	}
	return text
		.match(/https?:\/\/[^\s"'<>`]+/g)
		?.at(-1)
		?.replace(/[).,;:]+$/, "");
}
