// @ultimate as other code sees it (`ultimate.agent.standing`): the project's standing session and its memory. Data
// only: no server and no React import, so our own UI can load it.

import {
	admin,
	agentTool,
	arr,
	bool,
	described,
	EpochMs,
	editor,
	type IdOf,
	int,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	Server,
	SessionId,
	type Static,
	str,
	union,
	unknown,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { agentPlugin } from "./plugin.ts";

/** What the global @ultimate asks the overview for; nothing: a line a project. */
export const OverviewWanted = obj({
	project: opt(described(str({ min: 1, max: 200 }), "A project's name or id: that project whole")),
	show: opt(
		described(oneOf("runs", "waits", "failed"), "Only the sessions that work now, wait for people, or failed"),
	),
	all: opt(described(bool(), "Everything at once, every project whole")),
});

export const MemoryKind = oneOf("decision", "fact", "lesson", "archive");
export type MemoryKind = Static<typeof MemoryKind>;

/** Where a memory comes from: an entry of a session's transcript. */
export const MemorySource = obj({ session: SessionId, entry: int({ min: 1 }) });
export type MemorySource = Static<typeof MemorySource>;

/** A memory's line in the index. */
export const MemoryLine = obj({ slug: str(), kind: MemoryKind, line: str(), updated: EpochMs });
export type MemoryLine = Static<typeof MemoryLine>;

/** A whole memory. */
export const Memory = obj({
	slug: str(),
	kind: MemoryKind,
	line: str(),
	updated: EpochMs,
	body: str(),
	source: opt(MemorySource),
});
export type Memory = Static<typeof Memory>;

/** The global @ultimate's kinds: also `taste`, what it keeps of the owners for every project's @ultimate. */
export const GlobalMemoryKind = oneOf("decision", "fact", "lesson", "archive", "taste");
export type GlobalMemoryKind = Static<typeof GlobalMemoryKind>;
export const GlobalMemoryLine = obj({ slug: str(), kind: GlobalMemoryKind, line: str(), updated: EpochMs });
export type GlobalMemoryLine = Static<typeof GlobalMemoryLine>;
export const GlobalMemory = obj({
	slug: str(),
	kind: GlobalMemoryKind,
	line: str(),
	updated: EpochMs,
	body: str(),
	source: opt(MemorySource),
});
export type GlobalMemory = Static<typeof GlobalMemory>;

/** One change of a `remember` batch, as `memory.ts` checks it. */
export type MemoryOp =
	| {
			readonly op: "add";
			readonly slug: string;
			readonly kind: MemoryKind;
			readonly line: string;
			readonly body: string;
			readonly source?: MemorySource;
	  }
	| {
			readonly op: "update";
			readonly slug: string;
			readonly kind?: MemoryKind;
			readonly line?: string;
			readonly body?: string;
			readonly source?: MemorySource;
	  }
	| { readonly op: "delete"; readonly slug: string };

const STATE = {
	/** The standing session; `null` while it is being made or after it was removed (`open` makes the next one). */
	session: union([SessionId, nul()]),
	/** The memory index, by slug; `null` for a person who holds the thing anywhere but at its place. */
	index: union([arr(MemoryLine), nul()]),
};
const METHODS = {
	/** The standing session, made first when there is none (an owner's call). */
	open: method(obj({}), obj({ session: SessionId })),
	/** The memories of `slugs` in full, by slug; an unknown slug is left out. A person asks at the thing's place. */
	readMemories: method(obj({ slugs: arr(str(), { max: 150 }) }), arr(Memory)),
	/**
	 * Applies a batch of `MemoryOp`s, whole or not at all; the standing session's agents only. The ops are checked one
	 * by one on the server (`unknown()`), so a refusal names the op and what is wrong with it.
	 */
	remember: method(obj({ ops: arr(unknown(), { min: 1 }) }), obj({ done: str() })),
	/** Deletes a memory for good, as a person at the thing's place. */
	forget: method(obj({ slug: str() })),
};

/** @ultimate in a project: at most one per project (`override`: one per place, the nearest applies). */
export const StandingKind = agentPlugin.thing("standing", {
	version: 2, // the memory has a tick of its own
	// The owner flag is no rung: the server's `making` asks for it.
	make: { atLeast: admin, for: "people" },
	override: true,
	state: STATE,
	methods: METHODS,
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["session"], atLeast: viewer },
		// A guest of one session is Participant on things from above too: the server also asks where a person holds it.
		memory: { label: messages.message("tickMemory"), gives: ["index", "readMemories"], atLeast: participant },
		use: { label: messages.message("tickUse"), for: "people", gives: ["read", "open"], atLeast: participant },
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["memory", "forget"], atLeast: editor },
		write: {
			label: messages.message("tickWrite"),
			for: "agents",
			gives: ["read", "memory", "remember"],
			atLeast: participant,
		},
	},
});

/**
 * The global @ultimate: one, right at Global. A kind of its own, since a `StandingKind` there would be the @ultimate of
 * every project without one. Every tick wants Admin, which below Global only its own session's agents have, and the
 * server gives owners and that session alone anything.
 */
const GlobalKindV1 = agentPlugin.thing("global", {
	version: 1,
	make: { atLeast: admin, for: "people" },
	override: true,
	state: STATE,
	methods: METHODS,
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["session"], atLeast: admin },
		memory: { label: messages.message("tickGlobalMemory"), gives: ["index", "readMemories"], atLeast: admin },
		use: { label: messages.message("tickUse"), for: "people", gives: ["read", "open"], atLeast: admin },
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["memory", "forget"], atLeast: admin },
		write: {
			label: messages.message("tickWriteGlobal"),
			for: "agents",
			gives: ["read", "memory", "remember"],
			atLeast: admin,
		},
	},
});

/** Version 2: its memory has the kind `taste`, which every project's @ultimate reads. */
export const GlobalKind = GlobalKindV1.evolve((e) =>
	e
		.state("index", union([arr(GlobalMemoryLine), nul()]))
		.method("readMemories", obj({ slugs: arr(str(), { max: 150 }) }), arr(GlobalMemory)),
);

/** An @ultimate's thing, a project's or the global one. */
export type StandingId = IdOf<typeof StandingKind>;
export const StandingId = str<StandingId>();

/**
 * What an agent is told as a run of its starts, where it changed since it was told last: the state of things for
 * @ultimate, the memory's changes for every session (`note.ts`). It starts no run and is nobody's message: the page
 * draws nothing for it.
 */
export type Note = {
	/** What is true; empty: not told. */
	readonly now: string;
	/** The memory's lines added or changed since, and the slugs deleted. */
	readonly changed: string[];
	readonly gone: string[];
};
export const NoteEntry = agentPlugin.entry<Note>("note");

/** What woke @ultimate, in older chats, once a compaction it started had ended: with a summary, or without one. */
export type BackData = { readonly compacted: boolean };
export const BackEntry = agentPlugin.entry<BackData>("back");

/**
 * What wakes @ultimate once its own conversation started afresh, right after the reset that holds `handoff`, as @ultimate
 * wrote it for itself: the first message of its new context.
 */
export type FreshData = { readonly handoff: string };
export const FreshEntry = agentPlugin.entry<FreshData>("fresh");

/**
 * A person's own words in another chat, which the server passed on to an @ultimate or to the Ultimate above all projects, as
 * the agent there asked (`ultimate.crew`). Only server code writes it, so its data is the record. `project`: where they said
 * it, empty above all projects; `question`: the questions of the card they answered, empty for a message; `at`: when it was
 * passed on; `by`: the session whose agent passed it on; `note`: what that agent adds, nobody's word.
 */
export type PassedData = {
	readonly person: string;
	readonly name: string;
	readonly said: string;
	readonly question: string;
	readonly from: string;
	readonly entry: number;
	readonly project: string;
	readonly to: string;
	readonly at: number;
	readonly by: string;
	readonly note: string;
};
export const PassedEntry = agentPlugin.entry<PassedData>("passed");

/** What every agent that people talk to is told of what it makes for them: @ultimate, Ultimate, coordinators, side chats, specialists. */
export const SHOW =
	"- **Show what you make:** a widget, a document or a board you made for a person you open beside the chat in the same turn (`pi__things__workspace__open`). Where you ask them to look at it or do something with it, the card holds its plain link: a thing as `[its name](/at/w/<workspace>/t/<thing>)`, a preview by its address, a file by its whole path.";

/**
 * What an agent that people talk to is told of a person's wish to escalate: `up`, where it goes from there and how; `kept`, when
 * their words stay where they said them, since that tier's readers may differ, and what to do then.
 */
export const escalate = (up: string, kept = "") =>
	`**Escalating:** when a person asks you to escalate something, pass it on or bring it to Ultimate, in any words, it goes exactly one tier up, at once and so that it wakes the one there: ${up} Their message comes first, whole and word for word, quoted with their name; your own short context below it. Tell them in a line where it went.${kept && ` ${kept}`}`;

const WITHOUT_THEIR_WORDS =
	"their words go on in no way, not even quoted: tell them in a line why their words stay here, and that they can write to @ultimate themselves; where it helps, send it a short message of your own of what is wanted, without their words.";

/** `escalate`'s `kept` for a chat whose words may not go to the project's @ultimate, as the server found for this request. */
export const KEPT_HERE = `This chat is Private, or somebody who reads @ultimate's chat may not open this one, so ${WITHOUT_THEIR_WORDS}`;

/** `escalate`'s `kept` for a chat whose words go to the project's @ultimate by `tool`, which refuses them where they have to stay. */
export const keptWhenRefused = (tool: string) =>
	`Where \`${tool}\` refuses \`quoted\` (this chat is Private, or somebody who reads @ultimate's chat may not open this one), ${WITHOUT_THEIR_WORDS}`;

/** The global @ultimate's tool, for scripts, that calls `ProjectSetup`. */
export const SET_UP_PROJECT = agentTool(GlobalKind.name, "set_up_project");

export const ProjectWanted = {
	folder: str({ min: 1, max: 4_096 }),
	/** The address to clone from into `folder`. */
	repository: str({ min: 1, max: 2_000 }),
	name: str({ min: 1, max: 200 }),
};

/** The tools, for scripts, that read and change Repository settings: the global one's for any project, @ultimate's for its own. */
export const REPOSITORY_SETTINGS = agentTool(GlobalKind.name, "repository_settings");
export const OWN_REPOSITORY_SETTINGS = agentTool(StandingKind.name, "repository_settings");

const Command = str({ min: 1, max: 4_000 });
const Check = obj({ command: Command, minutes: opt(int()) });

/** The settings that can be changed. The limits are `ultimate.branches`'. */
export const RepositoryFields = {
	/** By name or id. */
	project: str({ min: 1, max: 200 }),
	checks: arr(Check, { max: 50 }),
	setup: arr(Command, { max: 50 }),
	/** Single commands of the two lists; the rest of a list stays. */
	add: obj({ checks: opt(arr(Check, { max: 50 })), setup: opt(arr(Command, { max: 50 })) }),
	remove: obj({ checks: opt(arr(Command, { max: 50 })), setup: opt(arr(Command, { max: 50 })) }),
	push: str({ max: 200 }),
	target: str({ min: 1, max: 200 }),
	isolate: bool(),
	/** How a branch's app starts, one command with `$PORT`; empty: no previews. */
	preview: str({ max: 4_000 }),
	/** Run in the project's folder once a landing moved the target; empty: none. */
	after: str({ max: 4_000 }),
	/** Relative to the worktree, given whole to every coordinator; the whole list. */
	files: arr(str({ min: 1, max: 500 }), { max: 20 }),
	/** Tools the project's agents get beside what they always have, by the names agents call them; the whole list. */
	tools: arr(str({ min: 1, max: 200, pattern: "^[a-z][A-Za-z0-9_]*__[A-Za-z0-9_]+$" }), { max: 50 }),
	/** Checks no landing waits for; what is left out stays. */
	background: obj({
		checks: opt(arr(Check, { max: 50 })),
		every: opt(int()),
		landings: opt(int()),
		quiet: opt(int()),
	}),
};
/** What to change of a project's, which only the global @ultimate names; nothing: it is only read. */
export const RepositoryWanted = obj({
	project: opt(RepositoryFields.project),
	checks: opt(RepositoryFields.checks),
	setup: opt(RepositoryFields.setup),
	add: opt(RepositoryFields.add),
	remove: opt(RepositoryFields.remove),
	push: opt(RepositoryFields.push),
	target: opt(RepositoryFields.target),
	isolate: opt(RepositoryFields.isolate),
	preview: opt(RepositoryFields.preview),
	after: opt(RepositoryFields.after),
	files: opt(RepositoryFields.files),
	tools: opt(RepositoryFields.tools),
	background: opt(RepositoryFields.background),
});
export type RepositoryWanted = Static<typeof RepositoryWanted>;

/** How a project lands, as an agent is told it: what looks like a secret is blanked. */
const Checks = arr(obj({ command: str(), minutes: int() }));
const LANDING = { checks: Checks, setup: arr(str()), push: str() };
const BackgroundShown = obj({ checks: Checks, every: int(), landings: int(), quiet: int() });
export const RepositoryShown = obj({
	...LANDING,
	target: str(),
	isolate: bool(),
	preview: str(),
	after: str(),
	files: arr(str()),
	tools: arr(str()),
	background: BackgroundShown,
});
export type RepositoryShown = Static<typeof RepositoryShown>;

/** What a folder says of it by itself, in an older Ultimate's settings and git's remotes. Nobody set it here. */
export const FoundInFolder = obj({
	...LANDING,
	/** Each with the address a push goes to. */
	remotes: arr(obj({ name: str(), address: str() })),
	notes: arr(str()),
});
export type FoundInFolder = Static<typeof FoundInFolder>;

export const RepositoryNow = obj({
	project: WorkspaceId,
	name: str(),
	folder: str(),
	/** What a change replaced: those fields alone. */
	before: obj({
		checks: opt(LANDING.checks),
		setup: opt(LANDING.setup),
		push: opt(LANDING.push),
		target: opt(str()),
		isolate: opt(bool()),
		preview: opt(str()),
		after: opt(str()),
		files: opt(arr(str())),
		tools: opt(arr(str())),
		background: opt(BackgroundShown),
	}),
	now: RepositoryShown,
	/** What a change means for what lands and works there, in sentences. */
	notes: arr(str()),
	/** Only where nothing was to be changed. */
	found: opt(FoundInFolder),
});
export type RepositoryNow = Static<typeof RepositoryNow>;

/** A model as people say it, by name or id. What is left out stays; `provider` only where the name fits several. */
export const ModelFields = {
	model: str({ min: 1, max: 200 }),
	provider: str({ min: 1, max: 200 }),
	thinking: ThinkingLevel,
};
const ModelWanted = {
	model: opt(ModelFields.model),
	provider: opt(ModelFields.provider),
	thinking: opt(ModelFields.thinking),
};

/** A model as an agent tells people of it; `null`: none. */
export const ModelShown = union([obj({ name: str(), providerName: str(), thinking: ThinkingLevel }), nul()]);
export type ModelShown = Static<typeof ModelShown>;

/** @ultimate's tool, for scripts, that reads and changes the model a coordinator of its project is on. */
export const COORDINATOR = agentTool(StandingKind.name, "coordinator");

/** @ultimate's tool that writes to Ultimate above all projects. */
export const REPORT = agentTool(StandingKind.name, "report");

/** `branch`: its id, its session's or its title. Without anything of a model it is only read. */
export const CoordinatorWanted = obj({ branch: str({ min: 1, max: 200 }), ...ModelWanted });
export type CoordinatorWanted = Static<typeof CoordinatorWanted>;

export const CoordinatorNow = obj({
	title: str(),
	/** What a change replaced. */
	before: opt(ModelShown),
	now: ModelShown,
	/** How its main conversation stood at the call; `failed` with why. */
	run: oneOf("idle", "busy", "failed", "stopped"),
	why: str(),
	notes: arr(str()),
});
export type CoordinatorNow = Static<typeof CoordinatorNow>;

/** @ultimate's tool, for scripts, that reads and changes what else of its project is set. */
export const CONFIGURE = agentTool(StandingKind.name, "configure");

/** The parts of a project's settings: a call changes one of them, or reads all. */
export const SettingsFields = {
	/** Whether agents get the skills of the home folder, and the project's own. */
	skills: obj({ home: opt(bool()), project: opt(bool()) }),
	/** What new sessions start with. Whether they are Private is people's to say. */
	sessions: obj({ ...ModelWanted, folder: opt(str({ min: 1, max: 4_096 })) }),
	/** Ultimate's functions, by name: on or off. */
	functions: map(bool()),
};
export const SettingsWanted = obj({
	skills: opt(SettingsFields.skills),
	sessions: opt(SettingsFields.sessions),
	functions: opt(SettingsFields.functions),
});
export type SettingsWanted = Static<typeof SettingsWanted>;

const Skills = obj({ home: bool(), project: bool() });
/** `folder`: `null` for a new scratch folder each. */
const Sessions = obj({ model: ModelShown, folder: union([str(), nul()]) });
/** `null`: switched off there. */
export const SettingsShown = obj({
	skills: union([Skills, nul()]),
	sessions: union([Sessions, nul()]),
	functions: union([SettingsFields.functions, nul()]),
});
export type SettingsShown = Static<typeof SettingsShown>;

export const SettingsNow = obj({
	name: str(),
	/** The part a change replaced. */
	before: obj({ skills: opt(Skills), sessions: opt(Sessions), functions: opt(SettingsFields.functions) }),
	now: SettingsShown,
	/** Whom a change reaches and from when on, and what else it means. */
	notes: arr(str()),
});
export type SettingsNow = Static<typeof SettingsNow>;

/** What became of it, for the agent to tell the owner. */
export const ProjectReady = obj({
	project: WorkspaceId,
	name: str(),
	folder: str(),
	/** The session of its @ultimate; `null`: it has none yet. */
	ultimate: union([SessionId, nul()]),
	/** What was done, and what was there already, in sentences. */
	done: arr(str()),
	/** What it doesn't have, and why. */
	missing: arr(str()),
	/** What its folder says of landing. Nothing of it was set. */
	found: FoundInFolder,
});
export type ProjectReady = Static<typeof ProjectReady>;

/**
 * Whether `session` is the chat of Ultimate above all projects, told to everyone who may read that chat: the page draws it
 * as such for one it was shared with too, who may not read the global one's thing.
 */
export const AboveAll = agentPlugin.remote("above-all", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { above: bool() },
});

/**
 * For the worker of `session`: a project an owner asked for in the global @ultimate's, the settings of a repository, and what an
 * @ultimate sets in its own project. Whoever
 * knows how serves it (`ultimate.setup`, which finds out who may); without that the tools fail.
 */
export const ProjectSetup = agentPlugin.remote("project-setup", {
	version: 7, // tools for the project's agents
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Has a project in `folder`, set up in the name of the one owner whose message the run of tool call `task` answers. */
		setUp: method(
			obj({
				conversation: ConversationKey,
				task: int(),
				folder: ProjectWanted.folder,
				repository: opt(ProjectWanted.repository),
				name: opt(ProjectWanted.name),
			}),
			ProjectReady,
		),
		/**
		 * Reads or changes a repository's settings: any project's for the global @ultimate, in the name of the one owner whose
		 * own words that run answers; its own project's for an @ultimate, and to read for a coordinator.
		 */
		repository: method(obj({ conversation: ConversationKey, task: int(), wanted: RepositoryWanted }), RepositoryNow),
		/** For a project's @ultimate: the model of one of its coordinators, read or changed; one whose run failed then goes on. */
		coordinator: method(
			obj({ conversation: ConversationKey, task: int(), wanted: CoordinatorWanted }),
			CoordinatorNow,
		),
		/** For a project's @ultimate: what else is set there, one part of it changed first. */
		configure: method(obj({ conversation: ConversationKey, task: int(), wanted: SettingsWanted }), SettingsNow),
	},
});
