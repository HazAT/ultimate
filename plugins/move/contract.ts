// A project moved from another Pi: its old conversations (`ultimate.move.archive`), to read and to search, never to go
// on with; and the calls that export a project and import one. Data only.
import {
	arr,
	bool,
	type IdOf,
	int,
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
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { movePlugin } from "./plugin.ts";

export const Conversation = obj({
	conversation: int(),
	title: str(),
	label: str(),
	start: int(),
	last: int(),
	said: int(),
	steps: int(),
});
export type Conversation = Static<typeof Conversation>;

const Kind = oneOf("person", "agent", "message", "note", "step", "document");
export const Entry = obj({
	entry: int(),
	part: int(),
	at: int(),
	kind: Kind,
	what: str(),
	text: str(),
	output: str(),
	/** The ids of the pictures shown with it, for `picture`. */
	pictures: arr(str()),
});
export type Entry = Static<typeof Entry>;

export const Hit = obj({
	conversation: int(),
	title: str(),
	entry: int(),
	at: int(),
	kind: Kind,
	what: str(),
	/** Around the match, which stands in ⟦ ⟧. */
	snippet: str(),
});
export type Hit = Static<typeof Hit>;
export const Found = obj({ hits: arr(Hit), more: bool(), loose: bool() });
export type Found = Static<typeof Found>;

export const SearchArgs = obj({
	query: str({ min: 1, max: 500 }),
	conversation: opt(int({ min: 1 })),
	steps: bool(),
	limit: int({ min: 1, max: 50 }),
});
export const ReadArgs = obj({
	conversation: int({ min: 1 }),
	from: opt(int({ min: 0 })),
	before: opt(int({ min: 0 })),
	steps: bool(),
	limit: int({ min: 1, max: 400 }),
});
export const Page = obj({ entries: arr(Entry), more: bool() });

export const About = obj({
	/** The project's name on the Pi it came from. */
	from: str(),
	taken: int(),
	conversations: int(),
	parts: int(),
	first: int(),
	last: int(),
});
export type About = Static<typeof About>;

const READS = ["about", "conversations", "read", "search", "picture"] as const;

export const ArchiveView = movePlugin.view("archive");

/** One per project moved here, made by the import alone. */
export const ArchiveKind = movePlugin.thing("archive", {
	version: 1,
	state: {
		/** What is in it; `null` while it is being filled, or not for this caller. */
		about: union([About, nul()]),
	},
	methods: {
		conversations: method(obj({}), arr(Conversation)),
		read: method(ReadArgs, Page),
		search: method(SearchArgs, Found),
		/** A picture of a conversation, base64; `null`: there is none of that id. */
		picture: method(obj({ id: str({ min: 1, max: 20 }) }), union([obj({ type: str(), data: str() }), nul()])),
	},
	ticks: {
		// The server lets people in only at the project itself, not as a guest of a session below.
		open: { label: messages.message("tickRead"), for: "people", gives: [...READS], atLeast: viewer },
		// The server also asks who reads along in the session.
		look: { label: messages.message("tickLook"), for: "agents", gives: [...READS], atLeast: participant },
	},
	/** The project's name on the Pi it came from. */
	input: obj({ from: str() }),
});

export type ArchiveId = IdOf<typeof ArchiveKind>;
export const ArchiveId = str<ArchiveId>();

/**
 * The two tools' switches: one seeded in Pi, a place overrides it. Off from the start, and no agent switches them: Ultimate
 * above all projects opens one for a move (`Moving.open`), and the move's end closes it again.
 */
export const MOVE_SWITCHES = ["export", "import"] as const;
export type MoveSwitch = (typeof MOVE_SWITCHES)[number];
export const MoveToolsKind = movePlugin.thing("tools", {
	...toolSwitches(MOVE_SWITCHES, "Move"),
	seed: { name: "Move", input: { disabled: ["export", "import", "manage"] as ("export" | "import" | "manage")[] } },
});

/** The call that asks, as the server looks up whose run it is. */
const Call = { conversation: ConversationKey, task: int() };

export const Exported = obj({
	/** The move file, on This device. */
	file: str(),
	bytes: int(),
	conversations: int(),
	/** The chats' pictures that go, as they are: nothing masks a secret in a picture. */
	pictures: int(),
	/** Who could read the project's chats here, by name: on the new Pi, everyone with a role in the project reads them. */
	readers: arr(str()),
	/** What stays behind, and why. */
	left: arr(str()),
	/** What was open: questions, to-dos, automations, goals. */
	open: arr(str()),
	/** Branches whose commit no remote has: they don't arrive unless somebody pushes them. */
	unpushed: arr(str()),
	/**
	 * Files git ignores in the project's folder, but dependencies and build output: neither git nor the move file carries
	 * them, so the owner copies them by hand. A line each, largest first; `bytes` is their total.
	 */
	copy: obj({ folder: str(), files: arr(str()), bytes: int() }),
});
export type Exported = Static<typeof Exported>;

export const Imported = obj({
	/** The project it went into; empty: only read, nothing was changed. */
	project: str(),
	from: str(),
	/** Where it was exported, and what its repository is: what `set_up_project` takes. */
	exportedAt: int(),
	remotes: arr(obj({ name: str(), url: str() })),
	/** It was imported here before: nothing was changed. */
	again: bool(),
	done: arr(str()),
	/** What didn't come over, and why. */
	left: arr(str()),
	/** Who reads its old conversations here, by name. */
	readers: arr(str()),
	archive: union([ArchiveId, nul()]),
	/** The archive's address on the page, for a link; empty: none. */
	link: str(),
	/** The project's @ultimate, which got the handoff. */
	ultimate: union([SessionId, nul()]),
});
export type Imported = Static<typeof Imported>;

/** For a session's own worker: the project's @ultimate exports, Ultimate above all projects imports. */
export const Moving = movePlugin.remote("moving", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		export: method(obj({ ...Call, handoff: str({ min: 1, max: 20_000 }) }), Exported),
		import: method(
			obj({ ...Call, file: str({ min: 1, max: 4_096 }), project: opt(str({ min: 1, max: 200 })) }),
			Imported,
		),
		/** Ultimate above all projects switches a tool on for a move, or off again; answers those on now. */
		open: method(obj({ ...Call, tool: oneOf(...MOVE_SWITCHES), on: bool() }), obj({ on: arr(str()) })),
	},
});
