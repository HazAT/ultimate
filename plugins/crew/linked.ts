// Two projects whose @ultimates work together, as an owner linked them (`links.ts`): the tools' names, what their messages
// leave in a chat, and what a sidebar and a session's own process are asked. Data only, for every host.
import {
	agentTool,
	arr,
	bool,
	EpochMs,
	int,
	method,
	obj,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { CrewToolsKind } from "./contract.ts";
import { crewPlugin } from "./plugin.ts";

export const LINK = agentTool(CrewToolsKind.name, "link");
export const UNLINK = agentTool(CrewToolsKind.name, "unlink");
export const WRITE_LINKED = agentTool(CrewToolsKind.name, "write_linked");

/**
 * A linked @ultimate's message, in the other one's chat: `from` its session, `project` its project's name. `builder`: no
 * link, as one of the two projects' repository holds Ultimate's plugins.
 */
export type LinkedData = {
	readonly from: SessionId;
	readonly project: string;
	readonly message: string;
	readonly at: number;
	readonly builder?: boolean;
};
export const LinkedEntry = crewPlugin.entry<LinkedData>("linked");

/** That a link was made or ended, in both @ultimates' chats and above all projects. It wakes nobody. */
export const LineData = obj({ made: bool(), projects: arr(str()), why: str(), at: EpochMs });
export type LineData = Static<typeof LineData>;
export const LinkLine = crewPlugin.entry<LineData>("link-line");

/** For a person who may read @ultimate `session`: its links, the sidebar's rows. */
export const LinksOf = crewPlugin.remote("links-of", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/** `paused`: a direction is refused, as somebody who reads one side may not read the other. */
		links: arr(obj({ other: SessionId, project: WorkspaceId, last: EpochMs, paused: bool() })),
		/** Whether this person is an owner of this Pi, who may end them. */
		owner: bool(),
	},
	methods: { end: method(obj({ other: SessionId })) },
});

/** The tool call that asks, as Durable numbers it. */
const Call = { conversation: ConversationKey, task: int() };

/** The other project, by its name; from above all projects both. */
export const Projects = arr(str({ min: 1, max: 200 }), { min: 1, max: 2 });

/** For session `session`'s own worker: links made on an owner's words, and the messages between linked @ultimates. */
export const Linking = crewPlugin.remote("linking", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** `projects`: the other one, or both from above all projects. Answers their names, and whether they were linked before. */
		link: method(obj({ ...Call, projects: Projects }), obj({ projects: arr(str()), again: bool() })),
		unlink: method(obj({ ...Call, projects: Projects }), obj({ projects: arr(str()) })),
		/** Answers where it went, and how many more go this hour and today. */
		write: method(
			obj({ task: int(), project: str({ min: 1, max: 200 }), message: str({ min: 1, max: 100_000 }) }),
			obj({ to: SessionId, project: str(), hour: int(), day: int() }),
		),
	},
});

/** Session `session`'s own process, for the server alone: leaves a line in its main conversation that wakes nobody. */
export const LinkWorker = crewPlugin.remote("link-worker", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { line: method(obj({ conversation: ConversationKey, id: str(), text: str(), data: LineData })) },
});
