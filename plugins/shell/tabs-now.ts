// What the tabs (tabs.tsx) and the sidebar tell each other: the sidebar says who works in a place, each person's browser keeps
// which tabs they closed, and a coordinator that is done says goodbye to whoever looked at it or wrote to it.
import { arr, bool, obj, oneOf, type PersonId, SessionId, str, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useLinks, useMe, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useEffect, useRef } from "react";
import { shellPlugin } from "./plugin.ts";
import type { OurBranch } from "./projects.ts";
import { type ForYou, isFinished, NOTHING_FOR_YOU, type State } from "./states.ts";

/** A coordinator that may have a tab. */
export type Tab = {
	readonly session: SessionId;
	readonly title: string;
	/** Its label, and its colour. */
	readonly topic: string;
	readonly hue: OurBranch["hue"];
	readonly state: State;
	/** What there is for this person. */
	readonly forYou: ForYou;
	/** Finished, but its session stays, with work nobody landed. */
	readonly kept: boolean;
};
/** A project as its tab names it. */
export type Named = { readonly name: string };
type TabsNow = {
	readonly ultimate: SessionId;
	/** None for the one above all projects. */
	readonly project?: Named;
	readonly state: State;
	readonly forYou: ForYou;
	readonly tabs: readonly Tab[];
};

// A slot outlives a reload of the plugin: in an open page new code finds what the old one put there. So whoever changes the shape of
// one without `stored` gives it a new name, here the next number; one with `stored` gets a higher version.

/** Of each place with an @ultimate, as the sidebar has it: only what this reader may see. For the page's life. */
export const TabsOf = shellPlugin.pageSlot<TabsNow | undefined>("tabs-now-4", { initial: undefined });

/** What there is for this person anywhere, as the sidebar has it. For the page's life. */
export const Total = shellPlugin.pageSlot<ForYou>("total", { initial: NOTHING_FOR_YOU });

/** What of it the Inbox has; `undefined`: the sidebar doesn't say. For the page's life. */
export const InInboxNow = shellPlugin.pageSlot<ForYou | undefined>("in-inbox", { initial: undefined });

/** Tells the tabs who works in `place`; `undefined`: nothing new. */
export function useTellTabs(place: WorkspaceId, now: TabsNow | undefined): void {
	const [, tell] = usePageSlot(TabsOf, place);
	const text = now && JSON.stringify(now);
	useEffect(() => {
		if (text !== undefined) tell(JSON.parse(text));
	}, [text, tell]);
}

/** Which coordinators of a project had a tab, and whether it is still open: per person on this device. */
const Opened = shellPlugin.pageSlot<readonly { readonly session: SessionId; readonly open: boolean }[]>("tabs", {
	initial: [],
	stored: { version: 1, schema: arr(obj({ session: SessionId, open: bool() })) },
});

export function useOpened(place: WorkspaceId | undefined) {
	const [all, set] = usePageSlot(Opened, place ?? "");
	return {
		/** One at work has its tab until it is closed; one that is kept, only if it had one. */
		has: ({ session, kept }: Tab) => all.find((each) => each.session === session)?.open ?? !kept,
		known: (session: SessionId) => all.some((each) => each.session === session),
		put: (sessions: readonly SessionId[], open: boolean) =>
			set((before) => [
				...before.filter((each) => !sessions.includes(each.session)),
				...sessions.map((session) => ({ session, open })),
			]),
	};
}

/** What @ultimate's page says of coordinators whose tab went: `unsent` is what stood in their message box. */
const Goodbyes = shellPlugin.pageSlot<
	readonly {
		readonly session: SessionId;
		readonly title: string;
		readonly how: "landed" | "concluded";
		readonly unsent: string;
	}[]
>("tabs-gone", {
	initial: [],
	stored: {
		version: 1,
		schema: arr(obj({ session: SessionId, title: str(), how: oneOf("landed", "concluded"), unsent: str() })),
		// Words of the person's own.
		evict: "last",
	},
});
export const useGoodbyes = (place: WorkspaceId) => usePageSlot(Goodbyes, place);

/** Between Pi Roam leaving an archived session for its project and our hearing that it is done, in ms. */
const JUST_NOW = 5_000;

type GoneProps = {
	readonly place: WorkspaceId;
	readonly ultimate: SessionId;
	readonly branches: readonly OurBranch[];
};

/** Takes the tab of each coordinator that is done away, and whoever looks at it to @ultimate. */
export function Gone({ place, ultimate, branches }: GoneProps) {
	const route = useRoute();
	const target = route.kind === "target" || route.kind === "at" ? route.target : undefined;
	const at = target?.kind === "workspace" ? target.workspace : undefined;
	const [opened, setOpened] = usePageSlot(Opened, place);
	const [, setGoodbyes] = useGoodbyes(place);
	const links = useLinks();
	const me = useMe();
	const person = me?.kind === "person" ? me.person : undefined;
	/** The coordinator on this page, or that was until just now. */
	const looked = useRef<{ readonly session: WorkspaceId; readonly left: number | undefined }>(undefined);
	useEffect(() => {
		const done = branches.filter(
			({ state, cleanup }) => isFinished(state) && (cleanup.state === "removing" || cleanup.state === "done"),
		);
		const isDone = (session: WorkspaceId) => done.some((each) => each.session === session);
		let now = looked.current;
		if (branches.some(({ session }) => session === at)) {
			// One that was done before it was opened is an old link, which says itself that it is gone.
			if (now?.session !== at) now = isDone(at!) ? undefined : { session: at!, left: undefined };
		} else now = at === place && now !== undefined ? { ...now, left: now.left ?? Date.now() } : undefined;
		looked.current = now;
		const leaves =
			now !== undefined && isDone(now.session) && (now.left === undefined || Date.now() - now.left < JUST_NOW);
		const gone = done.flatMap(({ session, title, state }) => {
			const looksAtIt = leaves && now?.session === session;
			if (session === null || !(looksAtIt || opened.some((each) => each.session === session))) return [];
			const unsent = person === undefined ? "" : unsentTo(session, person);
			return unsent === "" && !looksAtIt
				? []
				: [{ session, title, how: state === "landed" ? ("landed" as const) : ("concluded" as const), unsent }];
		});
		if (gone.length > 0)
			setGoodbyes((before) => [
				...before.filter((each) => !gone.some(({ session }) => session === each.session)),
				...gone,
			]);
		if (opened.some(({ session }) => isDone(session)))
			setOpened((before) => before.filter(({ session }) => !isDone(session)));
		if (!leaves) return;
		looked.current = undefined;
		links.replace({ kind: "workspace", workspace: ultimate }, { kind: "default" });
	}, [at, place, ultimate, branches, opened, setOpened, setGoodbyes, links, person]);
	return null;
}

/**
 * What `person` wrote to `session` on this device and didn't send, or sent without an answer. Read where Pi Roam's message box
 * keeps it (its slots `pi.transcript.draft` and, with the patch drafts-stay (`upstream/README.md`), `pi.transcript.unanswered`): nothing hands
 * out the draft of an archived session.
 */
function unsentTo(session: SessionId, person: PersonId): string {
	const stored = (slot: string) =>
		Object.keys(localStorage)
			.filter(
				(key) => key.startsWith(`pi.page-slot:${person}:pi.transcript.${slot}:`) && key.includes(`:${session}/`),
			)
			.map((key) => JSON.parse(localStorage.getItem(key) ?? "{}").value);
	// biome-ignore lint/plugin/empty-fallback: no storage, or another shape than ours: nothing typed can be read.
	try {
		const sent: readonly { readonly message: readonly Segment[] }[] = stored("unanswered").flat();
		return [...sent.map(({ message }) => wordsOf(message)), ...stored("draft").map(wordsOf)].join("\n").trim();
	} catch {
		return "";
	}
}

type Segment = string | { readonly text?: string; readonly label?: string };
const wordsOf = (draft: readonly Segment[] | undefined) =>
	(draft ?? []).map((each) => (typeof each === "string" ? each : (each.text ?? `@${each.label ?? ""}`))).join("");
