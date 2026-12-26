// Style sheets several plugins bring, as the cards': a CSS module stands in the stylesheet of each plugin that imports
// it, under class names of that plugin's own, so the page had the cards' rules once for every plugin that draws one, and
// each change on the page, as an answer's words coming in, cost the more style work. Here the rules come as text, and
// whichever plugin brings them first gives them to the page; the others take its class names. These come from the rules'
// text, so a page that still runs an older copy after a load keeps its rules apart.

/** The rules of a style sheet, as `sheet` takes them (it is `String.raw`, named so that editors show them as CSS). */
export const css = String.raw;

/**
 * The class names of `rules` as a CSS module gives them, its rules given to the page once, however many plugins ask.
 * `name` starts each class name, as a CSS module's file does. Without a page, as in a test, only the names.
 */
export function sheet(name: string, rules: string): Readonly<Record<string, string>> {
	const text = rules.replace(COMMENT, "");
	const prefix = `ultimate_${name}_${hash(text)}_`;
	const classes: Record<string, string> = {};
	const scoped = text.replace(CLASS, (_, each: string) => {
		classes[each] = prefix + each;
		return `.${prefix}${each}`;
	});
	if (typeof document === "undefined") return classes;
	const shared = globalThis as { [GIVEN]?: Set<string> };
	shared[GIVEN] ??= new Set();
	if (!shared[GIVEN].has(prefix)) {
		shared[GIVEN].add(prefix);
		const page = new CSSStyleSheet();
		page.replaceSync(scoped);
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, page];
	}
	return classes;
}

/** The prefixes whose rules the page has, one set for all plugins' copies of this file. */
const GIVEN = Symbol.for("ultimate.sheets");

const COMMENT = /\/\*[\s\S]*?\*\//g;

/** A class in a selector: a dot before a name, not in a number (`0.5rem`). */
const CLASS = /(?<!\d)\.(-?[A-Za-z_][\w-]*)/g;

/** FNV-1a. */
function hash(text: string): string {
	let value = 0x811c9dc5;
	for (let at = 0; at < text.length; at++) value = Math.imul(value ^ text.charCodeAt(at), 0x01000193);
	return (value >>> 0).toString(36);
}
