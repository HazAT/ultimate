// This Pi as a whole, for the global @ultimate: what waits for its owner, who works, what a restart would cut off, and each
// project as its own @ultimate is told of it; by itself a line a project, the rest when it asks for it. Read when it asks:
// nothing here follows or stores anything.
import {
	type Ctx,
	isChordError,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	RequestInbox,
	RolePlaces,
	reportError,
	type SessionId,
	type Static,
	sessionOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { asksPeople } from "../shared/questions.ts";
import type { Doing, GlobalUltimate, NowPart } from "./contract.server.ts";
import type { OverviewWanted } from "./contract.ts";
import { type ProjectHere, projectsHere } from "./projects.ts";

type Root = Ctx<PiRoamPrincipal>;

/** The most of a question that is quoted, in characters. */
const QUOTED = 300;

/** What the global @ultimate asked for: a project, by name or id; only sessions that run, wait or failed; or all at once. */
export type Wanted = Static<typeof OverviewWanted>;

/** A session as the overview sees it: where it is, and what goes on there. */
type Seen = {
	readonly session: SessionId;
	readonly name: string;
	readonly project: WorkspaceId | undefined;
	readonly runs: boolean;
	readonly failed: string | undefined;
	readonly asked: boolean;
	readonly does: readonly Doing[];
};

const SHOWN = { runs: "that work now", waits: "that wait for people", failed: "whose run failed" } as const;

export async function overviewOf(
	{ session: own, maker }: GlobalUltimate,
	host: ServerRuntime["host"],
	parts: readonly NowPart[],
	wanted: Wanted,
	root: Root,
): Promise<string> {
	/** `read`, and in its place that `what` could not be read: one broken part costs only its lines. */
	const tried = async (what: string, read: () => Promise<string[]>): Promise<string[]> => {
		try {
			return await read();
		} catch (error) {
			root.abortSignal?.throwIfAborted();
			reportError(`agent: ${what} for the global overview`, error, root);
			return [`${what} could not be read.`];
		}
	};
	const all = await projectsHere(root);
	const asked = wanted.project?.trim().toLowerCase();
	const only =
		asked === undefined
			? undefined
			: all.find(({ name, project }) => project === asked || name.toLowerCase() === asked);
	if (asked !== undefined && only === undefined)
		return `There is no project "${wanted.project}". The projects: ${all.map(({ name, project }) => `${name} (${project})`).join("; ") || "none"}.`;
	const places = await sessionsOf(own, host, root);
	const projectOf = (session: SessionId) =>
		all.find(({ project }) => places.get(session)?.path.includes(project))?.project;
	const nameOf = (session: SessionId) =>
		`${places.get(session)?.name ?? "a session that is archived or gone"}, ${session}`;
	const doing: Doing[] = [];
	const silent: string[] = [];
	for (const { name, everywhere } of parts)
		silent.push(
			...(await tried(`What ${name} does`, async () => {
				doing.push(...((await everywhere?.(root)) ?? []));
				return [];
			})),
		);
	const inbox: { line: string; project: WorkspaceId | undefined }[] = [];
	const unread = await tried("The owner's Inbox", async () => {
		inbox.push(...(await inboxOf(maker, nameOf, projectOf, host, root)));
		return [];
	});
	const seen: Seen[] = [];
	const unseen = await tried("Who works", async () => {
		const facts = await (await root.get(Things, {})).factsOf({ rows: [...places.keys()] }, root);
		const asked = await Promise.all(
			facts.map(({ row }) => row !== own && asksPeople(row as string as SessionId, host, root)),
		);
		for (const [at, { row, summary }] of facts.entries()) {
			const session = row as string as SessionId;
			const { run, busy, reason } = (summary ?? { run: "idle", busy: 0 }) as Partial<SessionSummary>;
			// That it works itself while it asks is no news to it, but what is set up for it is.
			const isOwn = session === own;
			seen.push({
				session,
				name: nameOf(session),
				project: projectOf(session),
				runs: !isOwn && (run === "busy" || (busy ?? 0) > 0),
				failed: !isOwn && run === "failed" ? (reason ?? "") : undefined,
				asked: asked[at]!,
				does: doing.filter((each) => each.session === session),
			});
		}
		return [];
	});
	const isIn = (project: WorkspaceId | undefined) => only === undefined || project === only.project;
	const waiting = [...unread, ...inbox.filter(({ project }) => isIn(project)).map(({ line }) => line)];
	const sessionLines = (keep: (each: Seen) => boolean, does: (each: Doing) => boolean) => {
		const lines: string[] = [];
		for (const each of seen) {
			if (!isIn(each.project) || !keep(each)) continue;
			const said = [
				...(each.runs ? ["works now"] : []),
				...(each.failed === undefined ? [] : [`its run failed${each.failed === "" ? "" : ` (${each.failed})`}`]),
				...(each.asked ? ["asked people something"] : []),
				...each.does.filter(does).map(({ does, cut }) => `${does}${cut ? " (a restart cuts it off)" : ""}`),
			];
			if (said.length > 0) lines.push(`- ${each.name}: ${said.join("; ")}`);
		}
		return [...lines, ...unseen, ...silent];
	};
	const projectLines = async ({ name, project, ultimate }: ProjectHere) => {
		const lines = [`## ${name} (${project})`];
		if (ultimate === null) return [...lines, "It has no @ultimate."];
		lines.push(`Its @ultimate: session ${ultimate}`);
		for (const part of parts)
			lines.push(...(await tried(`What ${part.name} says of it`, () => part.lines(ultimate, root))));
		return lines;
	};
	const section = (title: string, lines: readonly string[]) =>
		[`# ${title}`, ...(lines.length === 0 ? ["Nothing."] : lines)].join("\n");
	const where = only === undefined ? "" : ` in ${only.name}`;

	if (wanted.show !== undefined) {
		const { show } = wanted;
		const keep = {
			runs: (each: Seen) => each.runs || each.does.some(({ cut }) => cut),
			waits: (each: Seen) => each.asked,
			failed: (each: Seen) => each.failed !== undefined,
		}[show];
		const lines = sessionLines(keep, (each) => show !== "runs" || each.cut === true);
		return [
			...(show === "waits" ? [section(`Waits for the owner you work for${where}`, waiting)] : []),
			section(`Sessions${where} ${SHOWN[show]}`, lines),
			...(show === "failed" ? [STUCK] : []),
		].join("\n\n");
	}
	if (only !== undefined)
		return [
			section(`Waits for the owner you work for${where}`, waiting),
			section(
				`Sessions${where} where something goes on, failed or waits`,
				sessionLines(
					() => true,
					() => true,
				),
			),
			(await projectLines(only)).join("\n"),
		].join("\n\n");
	if (wanted.all === true) {
		const projects = (await Promise.all(all.map(projectLines))).flat();
		return [
			section("Waits for the owner you work for", waiting),
			section(
				"Sessions where something goes on, failed or waits",
				sessionLines(
					() => true,
					() => true,
				),
			),
			section("Projects", projects),
		].join("\n\n");
	}
	// A line a project: how many work, wait or failed, and what waits for the owner there.
	const counted = (project: WorkspaceId | undefined) => {
		const here = seen.filter((each) => each.project === project);
		const runs = here.filter((each) => each.runs || each.does.some(({ cut }) => cut)).length;
		const waits = here.filter((each) => each.asked).length;
		const failed = here.filter((each) => each.failed !== undefined).length;
		const owner = inbox.filter((each) => each.project === project).length;
		const said = [
			...(runs > 0 ? [`${runs} at work`] : []),
			...(waits > 0 ? [`${waits} waiting for people`] : []),
			...(failed > 0 ? [`${failed} failed`] : []),
			...(owner > 0 ? [`${owner} for you to answer`] : []),
		];
		return said.length === 0 ? "quiet" : said.join(", ");
	};
	const outside = counted(undefined);
	return [
		section("Waits for the owner you work for", [
			...unread,
			...(inbox.length === 0 ? [] : [`${inbox.length} in the Inbox: overview({ show: "waits" }) lists them.`]),
		]),
		section("Projects, a line each", [
			...all.map(
				({ name, project, ultimate }) =>
					`- ${name} (${project}): ${counted(project)}${ultimate === null ? "; it has no @ultimate" : `; its @ultimate: session ${ultimate}`}`,
			),
			...(outside === "quiet" ? [] : [`- Outside projects: ${outside}`]),
			...unseen,
			...silent,
		]),
		MORE,
	].join("\n\n");
}

/** Where failed runs are told of more, with those stopped by hand, and woken again. */
const STUCK =
	"ultimate__crew__tools__stuck lists these with the start of each error and the last words, those stopped by hand too; ultimate__crew__tools__go_on wakes them once the cause is mended.";

/** How to ask for more, said where something is left out. */
const MORE =
	'More: overview({ project: "<name or id>" }) has one project whole, with its coordinators, landings and automations; ' +
	'overview({ show: "runs" | "waits" | "failed" }) lists only those sessions, across the Pi or with `project`; ' +
	"overview({ all: true }) has everything at once.";

/** Every live session its agents may open, with its places from the top. */
async function sessionsOf(
	own: SessionId,
	host: ServerRuntime["host"],
	root: Root,
): Promise<ReadonlyMap<SessionId, { readonly name: string; readonly path: readonly string[] }>> {
	return host.root(
		async (as) => {
			const { list } = await as.get(RolePlaces, {
				under: PI_WORKSPACE,
				kind: SessionWorkspace.name,
				containers: false,
				makes: "",
				activity: false,
			});
			const watch = await list.watch(as);
			await watch.stop();
			return new Map(
				watch.value.rows.map(({ workspace, name, path }) => {
					// Without Global above them all.
					const places = path.slice(1).filter((place) => place.workspace !== workspace);
					return [
						sessionOf(workspace),
						{
							name: `"${name}" in ${places.map((place) => place.name).join(" / ") || "Global"}`,
							path: places.map((place) => place.workspace as string),
						},
					];
				}),
			);
		},
		root,
		{ principal: { kind: "worker", session: own } },
	);
}

/** What `person` is asked and can answer, each with the project it was asked in. */
async function inboxOf(
	person: GlobalUltimate["maker"],
	nameOf: (session: SessionId) => string,
	projectOf: (session: SessionId) => WorkspaceId | undefined,
	host: ServerRuntime["host"],
	root: Root,
): Promise<{ line: string; project: WorkspaceId | undefined }[]> {
	return host
		.root(
			async (as) => {
				const { rows } = await (await as.get(RequestInbox, {})).actionablePage({ limit: 100 }, as);
				return rows.map(({ conversation, description, why, type }) => {
					const words = description || why || type;
					const short = words.length > QUOTED ? `${words.slice(0, QUOTED)}…` : words;
					const where = conversation === undefined ? "asked outside a session" : nameOf(conversation.session);
					return { line: `- ${where}: ${short}`, project: conversation && projectOf(conversation.session) };
				});
			},
			root,
			{ principal: { kind: "person", person, name: "" } },
		)
		.catch((error) => {
			// No owner any more, or gone.
			if (isChordError(error, "forbidden"))
				return [{ line: "Whoever made you is no owner any more.", project: undefined }];
			throw error;
		});
}
