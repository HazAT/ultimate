// This Pi as a whole, for the global @ultimate: what waits for its owner, who works, what a restart would cut off, and each
// project as its own @ultimate is told of it. Read when it asks: nothing here follows or stores anything.
import {
	type Ctx,
	isChordError,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	RequestInbox,
	RolePlaces,
	reportError,
	type SessionId,
	sessionOf,
} from "@earendil-works/pi-roam/v1";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { asksPeople } from "../shared/questions.ts";
import type { Doing, GlobalUltimate, NowPart } from "./contract.server.ts";
import { projectsHere } from "./projects.ts";

type Root = Ctx<PiRoamPrincipal>;

/** The most of a question that is quoted, in characters. */
const QUOTED = 300;

export async function overviewOf(
	{ session: own, maker }: GlobalUltimate,
	host: ServerRuntime["host"],
	parts: readonly NowPart[],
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
	const names = await sessionsOf(own, host, root);
	const nameOf = (session: SessionId) => `${names.get(session) ?? "a session that is archived or gone"}, ${session}`;
	const doing: Doing[] = [];
	const silent: string[] = [];
	for (const { name, everywhere } of parts)
		silent.push(
			...(await tried(`What ${name} does`, async () => {
				doing.push(...((await everywhere?.(root)) ?? []));
				return [];
			})),
		);
	const waiting = await tried("The owner's Inbox", () => inboxOf(maker, nameOf, host, root));
	const sessions = await tried("Who works", async () => {
		const facts = await (await root.get(Things, {})).factsOf({ rows: [...names.keys()] }, root);
		const lines: string[] = [];
		for (const { row, summary } of facts) {
			const session = row as string as SessionId;
			const { run, busy, reason } = (summary ?? { run: "idle", busy: 0 }) as Partial<SessionSummary>;
			const does = doing.filter((each) => each.session === session);
			// That it works itself while it asks is no news to it, but what is set up for it is.
			const state =
				session === own
					? []
					: [
							...(run === "busy" || (busy ?? 0) > 0 ? ["works now"] : []),
							...(run === "failed" ? [`its run failed${reason === undefined ? "" : ` (${reason})`}`] : []),
							...((await asksPeople(session, host, root)) ? ["asked people something"] : []),
						];
			const said = [...state, ...does.map(({ does, cut }) => `${does}${cut ? " (a restart cuts it off)" : ""}`)];
			if (said.length > 0) lines.push(`- ${nameOf(session)}: ${said.join("; ")}`);
		}
		return lines;
	});
	const projects: string[] = [];
	for (const { name, project, ultimate } of await projectsHere(root)) {
		projects.push(`## ${name} (${project})`);
		if (ultimate === null) projects.push("It has no @ultimate.");
		else {
			projects.push(`Its @ultimate: session ${ultimate}`);
			for (const part of parts)
				projects.push(...(await tried(`What ${part.name} says of it`, () => part.lines(ultimate, root))));
		}
	}
	const section = (title: string, lines: readonly string[]) =>
		[`# ${title}`, ...(lines.length === 0 ? ["Nothing."] : lines)].join("\n");
	return [
		section("Waits for the owner you work for", waiting),
		section("Sessions where something goes on, failed or waits", [...sessions, ...silent]),
		section("Projects", projects),
	].join("\n\n");
}

/** Every live session its agents may open, with its places from the top. */
async function sessionsOf(
	own: SessionId,
	host: ServerRuntime["host"],
	root: Root,
): Promise<ReadonlyMap<SessionId, string>> {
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
						`"${name}" in ${places.map((place) => place.name).join(" / ") || "Global"}`,
					];
				}),
			);
		},
		root,
		{ principal: { kind: "worker", session: own } },
	);
}

/** What `person` is asked and can answer. */
async function inboxOf(
	person: GlobalUltimate["maker"],
	nameOf: (session: SessionId) => string,
	host: ServerRuntime["host"],
	root: Root,
): Promise<string[]> {
	return host
		.root(
			async (as) => {
				const { rows } = await (await as.get(RequestInbox, {})).actionablePage({ limit: 100 }, as);
				return rows.map(({ conversation, description, why, type }) => {
					const words = description || why || type;
					const short = words.length > QUOTED ? `${words.slice(0, QUOTED)}…` : words;
					return `- ${conversation === undefined ? "asked outside a session" : nameOf(conversation.session)}: ${short}`;
				});
			},
			root,
			{ principal: { kind: "person", person, name: "" } },
		)
		.catch((error) => {
			// No owner any more, or gone.
			if (isChordError(error, "forbidden")) return ["Whoever made you is no owner any more."];
			throw error;
		});
}
