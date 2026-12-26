// The U below the sidebar is Pi Roam's link to "/". Where "/" opens @ultimate (start.tsx) it would never show Home, so
// there it names Pi Roam's Home, which leads to Ultimate's where `ultimate.setup` runs. Only the link's address is ours:
// replacing the row it stands in (`RailFootView`) means a copy of all its buttons. Were its `data-*` names changed, the
// link leads to "/" again.
import { DefaultApp } from "@earendil-works/pi-roam/v1";
import { HomeApp } from "@earendil-works/pi-roam/v1/home";
import { homePath, useHeld, useLinkHref } from "@earendil-works/pi-roam/v1/web";
import { type RefObject, useLayoutEffect } from "react";
import { shellPlugin } from "./plugin.ts";

/** What the Pi's address opens with Start app "Ultimate". */
export const START = shellPlugin.app("start");

const APP = ["app"] as const;

/** Has the U below `rail`, in the same sidebar or drawer, open Home. */
export function useHomeLink(rail: RefObject<HTMLElement | null>): void {
	const start = useHeld(DefaultApp, {}, APP);
	const isOurs = start.kind === "ready" && start.held.data.app === START;
	const href = useLinkHref();
	useLayoutEffect(() => {
		const foot = rail.current
			?.closest("[data-coding-sidebar], [data-coding-drawer-kept]")
			?.querySelector("[data-coding-rail-foot]");
		if (!isOurs || !foot) return;
		const point = (path: string) => foot.querySelector("[data-coding-pi-mark]")?.setAttribute("href", href(path));
		const toHome = () => point(homePath([], HomeApp));
		toHome();
		// The narrow sidebar draws the link anew, at its other end.
		const drawn = new MutationObserver(toHome);
		drawn.observe(foot, { childList: true });
		return () => {
			drawn.disconnect();
			point(homePath([]));
		};
	}, [rail, isOurs, href]);
}
