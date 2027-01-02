// What sounds, read from lists Pi Roam gives this person: nothing here knows of a session they may not see. Mounted only
// while their sounds are on, so nobody else pays for the lists.
import { idOf, PI_WORKSPACE, RequestInbox, RolePlaces, ThingsList, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ReadAt, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	useAction,
	useHeld,
	useHeldEach,
	useRolePlaces,
	useSelection,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useCallback, useEffect, useMemo, useState } from "react";
import { isToRead } from "../automations/contract.web.ts";
import { RepositoryKind } from "../branches/contract.ts";
import { TO_READ } from "../shared/questions.ts";
import { LastActive, Loudness, On, type Volume } from "./contract.ts";
import { hear, listenFrom } from "./hear.ts";
import { soundsPlugin } from "./plugin.ts";

export function Sounds() {
	const [on] = usePreference(On);
	useEffect(() => {
		listenFrom(on ? Date.now() : Number.POSITIVE_INFINITY);
	}, [on]);
	return on ? <Listening /> : null;
}

const LIST = ["list"] as const;
const REVISION = ["revision"] as const;
const BRANCHES = ["branches"] as const;
const ACTIVITY = ["activity"] as const;
type Place = { readonly workspace: WorkspaceId; readonly path: readonly { readonly workspace: WorkspaceId }[] };

function Listening() {
	const [volume] = usePreference(Loudness);
	const held = useRolePlaces(PI_WORKSPACE, { containers: true });
	const places: readonly Place[] | undefined = held.kind === "ready" ? held.rows : undefined;
	/** The sessions seen since the page opened: a landing's session may be archived a moment later. */
	const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
	const see = useCallback(
		(rows: readonly string[]) =>
			setSeen((before) => (rows.every((row) => before.has(row)) ? before : new Set([...before, ...rows]))),
		[],
	);
	const tops = useMemo(() => topsOf(places ?? []), [places]);
	// Only for one who isn't in the whole Pi: sessions that were shared alone.
	const all = places === undefined || tops.some(({ path }) => path.length === 1);
	const sessions = useHeld(
		RolePlaces,
		all
			? undefined
			: { under: PI_WORKSPACE, kind: SessionWorkspace.name, containers: false, makes: "", activity: false },
		LIST,
	);
	const alone = useMemo(() => {
		const inside = new Set(places?.map(({ workspace }) => workspace));
		const rows: readonly Place[] = sessions.kind === "ready" ? sessions.held.data.list.rows : [];
		return rows.filter(({ path }) => !path.some(({ workspace }) => inside.has(workspace)));
	}, [places, sessions]);
	return (
		<>
			<Questions volume={volume} />
			{tops.map(({ workspace }) => (
				<Answers key={workspace} place={workspace} see={see} volume={volume} />
			))}
			{alone.map(({ workspace }) => (
				<AloneAnswers key={workspace} session={workspace} volume={volume} />
			))}
			<Landings places={places ?? []} seen={seen} volume={volume} />
		</>
	);
}

/** The places of `places` that no other of them holds. */
function topsOf(places: readonly Place[]): readonly Place[] {
	const known = new Set(places.map(({ workspace }) => workspace));
	return places.filter(
		({ workspace, path }) => !path.some((up) => up.workspace !== workspace && known.has(up.workspace)),
	);
}

/** Something was asked that this person may answer. */
function Questions({ volume }: { readonly volume: Volume }) {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const inbox = hold.kind === "ready" ? hold.held : undefined;
	const revision = inbox?.data.revision;
	const { overlap } = useAction(inbox);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision is what asks for the page again.
	useEffect(() => {
		if (inbox === undefined) return;
		void overlap((ctx) => inbox.plain.actionablePage({ limit: 100 }, ctx)).then((page) => {
			if (page.kind !== "done") return;
			// News and notes are quiet.
			for (const { request, raisedAt } of page.value.rows.filter((row) => !isToRead(row) && !TO_READ.has(row.type)))
				void hear("waits", request, raisedAt, volume);
		});
	}, [inbox, revision, overlap, volume]);
	return null;
}

type AnswersProps = {
	readonly place: WorkspaceId;
	readonly see: (rows: readonly string[]) => void;
	readonly volume: Volume;
};

/** New answers below `place`, in the sessions this person has opened before. */
function Answers({ place, see, volume }: AnswersProps) {
	const sessions = useSelection(LastActive, { workspace: place, screen: soundsPlugin.name });
	const rows = sessions.kind === "ready" ? sessions.rows : undefined;
	useEffect(() => {
		if (rows === undefined) return;
		see(rows.map(({ row }) => row));
		for (const { row, marks, summary } of rows) if (marks[ReadAt.name] !== undefined) answered(row, summary, volume);
	}, [rows, see, volume]);
	return null;
}

function AloneAnswers({ session, volume }: { readonly session: WorkspaceId; readonly volume: Volume }) {
	const hold = useWorkspace(session, ACTIVITY);
	const summary = hold.kind === "ready" ? hold.held.data.activity?.summary : undefined;
	useEffect(() => {
		answered(session, summary, volume);
	}, [session, summary, volume]);
	return null;
}

/** A summary is an open map: an answer's time is told by its type. */
function answered(
	session: string,
	summary: Readonly<Record<string, unknown>> | null | undefined,
	volume: Volume,
): void {
	const at = summary?.answeredAt;
	if (typeof at === "number" && at > 0) void hear("answered", `${session}:${at}`, at, volume);
}

type LandingsProps = {
	readonly places: readonly Place[];
	readonly seen: ReadonlySet<string>;
	readonly volume: Volume;
};

/** Branches of these places that landed or failed to, where this person sees the branch's session. */
function Landings({ places, seen, volume }: LandingsProps) {
	const lists = useHeldEach(
		ThingsList,
		places.map(({ workspace }) => ({ workspace, kind: RepositoryKind.name, from: "here" as const })),
		LIST,
	);
	const things = lists.flatMap((list, at) => {
		const row = list.kind === "ready" ? list.held.data.list.rows[0] : undefined;
		const thing = row === undefined ? undefined : idOf(RepositoryKind, row);
		return thing === undefined ? [] : [{ workspace: places[at]!.workspace, thing }];
	});
	const repositories = useHeldEach(RepositoryKind.contract, things, BRANCHES);
	useEffect(() => {
		for (const repository of repositories) {
			if (repository.kind !== "ready") continue;
			for (const { session, last } of repository.held.data.branches?.rows ?? [])
				if (last !== null && session !== null && seen.has(session))
					void hear(last.outcome, last.submission, last.at, volume);
		}
	}, [repositories, seen, volume]);
	return null;
}
