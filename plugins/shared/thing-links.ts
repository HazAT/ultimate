// A plain press on a link to a thing of this Pi (a widget, a document, a board…): the thing it names, so that it opens
// beside the chat, as the card "Showed something" does, instead of a page of its own. Ctrl, ⌘, Shift, Alt and the middle
// button stay the browser's.
import type { ThingId } from "@earendil-works/pi-roam/v1";

/** A press on a link to a thing: the thing, and the link pressed. */
export type PressedThing = { readonly thing: ThingId; readonly link: HTMLAnchorElement };

/**
 * The thing a plain press `event` (the main button, no key held, not taken yet) on a link names: `/at/w/<workspace>/t/<thing>`
 * or `/w/…/t/<thing>`, under the page's link base `root` (`useLinkHref()("/")`); `undefined` for any other press or link,
 * one to its Settings or a piece of it too.
 */
export function pressedThing(event: MouseEvent, root: string): PressedThing | undefined {
	if (event.defaultPrevented || event.button !== 0) return undefined;
	if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return undefined;
	const link = event.composedPath().find((each) => each instanceof HTMLAnchorElement);
	if (link === undefined || link.hasAttribute("download")) return undefined;
	const url = URL.parse(link.href);
	const base = URL.parse(root, location.href);
	if (url === null || base === null || url.origin !== base.origin) return undefined;
	const under = base.pathname.replace(/\/$/, "");
	if (under !== "" && !url.pathname.startsWith(`${under}/`)) return undefined;
	// The address's id is made here: the segment after `t` is a thing's.
	const thing = THING.exec(url.pathname.slice(under.length))?.[1] as ThingId | undefined;
	return thing === undefined ? undefined : { thing, link };
}

const THING = /^\/(?:at\/w\/[^/]+|w(?:\/[^/]+)+?)\/t\/([^/]+)$/;
