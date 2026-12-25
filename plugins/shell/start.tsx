// What the Pi's address opens, once an owner picked "Ultimate" as Start app: @ultimate's chat, else the Coding app's start
// screen. It draws nothing itself. Each move replaces the address, so Back never returns here. Anywhere but at home it
// hands the place on to the Coding app.
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { type AppProps, homePath, redirect, useLinks, useMe } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useState } from "react";
import { Guard } from "../shared/guard.tsx";
import { useFirstUltimate } from "./projects.ts";

export function StartApp({ path, focus }: AppProps) {
	const place = path.at(-1)?.workspace;
	const target = focus ?? (place === undefined ? undefined : ({ kind: "workspace", workspace: place } as const));
	const links = useLinks();
	const me = useMe();
	useLayoutEffect(() => {
		if (target !== undefined) links.replace(target, { kind: "app", app: CodingApp });
	}, [links, target]);
	// What this person used last is known only once they are.
	if (target !== undefined || me === undefined) return null;
	return (
		<Guard fallback={<ToStartScreen />} what="opening @ultimate">
			<ToUltimate />
		</Guard>
	);
}

/** How long @ultimate is looked for, in ms: a plugin of ours that doesn't run never answers. */
const PATIENCE = 8_000;

function ToUltimate() {
	const session = useFirstUltimate();
	const [late, setLate] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setLate(true), PATIENCE);
		return () => clearTimeout(timer);
	}, []);
	const links = useLinks();
	useLayoutEffect(() => {
		// The page keeps this drawn while it loads where the reader went meanwhile: that address stays.
		if (session && atHome()) links.replace({ kind: "workspace", workspace: session }, { kind: "default" });
	}, [links, session]);
	return session === null || (session === undefined && late) ? <ToStartScreen /> : null;
}

function ToStartScreen() {
	useLayoutEffect(() => {
		if (atHome()) redirect(homePath([], CodingApp));
	}, []);
	return null;
}

const atHome = () => location.pathname === "/";
