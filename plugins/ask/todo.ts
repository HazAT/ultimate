// What an agent asks people to do themselves, as its readers see it: a command to run in a terminal of their own, words to
// say in another chat, or something without either. Data only, for any host.
import {
	arr,
	bool,
	bytes,
	EpochMs,
	editor,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	type RequestId,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { askPlugin } from "./plugin.ts";
import { todoMessages } from "./todo-messages.ts";

/** The tool, offered to the model by this name. */
export const ASK_TO_DO = "ask_to_do";
/** The tool that shows an agent how one stands, and its terminal. */
export const LOOK_AT_TO_DO = "look_at_to_do";

/** Its id is its request's in Pi Roam. */
export type TodoId = RequestId;
export const TodoId = str<TodoId>();

/** What the agent gets of a command: how it ends alone, or all that its terminal shows, while it runs too. */
export const Sees = oneOf("ending", "output");
export type Sees = Static<typeof Sees>;

/** How long a terminal can still be looked at once its command ended, in ms. */
export const KEPT_MS = 10 * 60_000;

const Someone = { person: PersonId, name: str() };

export const TodoState = union([
	/**
	 * `failed`: why its terminal didn't open the last time. `moved`: it didn't, as the machine's name or its folder is
	 * another one by now, which the card shows from then on.
	 */
	obj({ kind: lit("open"), failed: opt(str()), moved: opt(bool()) }),
	/** Somebody pressed Run: from here on nobody else can. */
	obj({ kind: lit("starting"), at: EpochMs, ...Someone }),
	/** `stopped`: they ended it, and it is about to be gone. */
	obj({ kind: lit("running"), at: EpochMs, ...Someone, stopped: bool() }),
	/** `exitCode` is `null` where nobody can say. */
	obj({
		kind: lit("ran"),
		at: EpochMs,
		...Someone,
		took: int({ min: 0 }),
		exitCode: union([int(), nul()]),
		stopped: bool(),
	}),
	/** `quiet`: they chose not to tell the agent. `words`: theirs to the agent. */
	obj({ kind: lit("done"), at: EpochMs, ...Someone, quiet: opt(bool()), words: opt(str()) }),
	/** They sent its message where it belongs; `changed`: in words of their own. */
	obj({ kind: lit("sent"), at: EpochMs, ...Someone, changed: bool() }),
	obj({ kind: lit("dismissed"), at: EpochMs, ...Someone, words: opt(str()) }),
	obj({ kind: lit("expired"), at: EpochMs }),
	/** Its agent took it back, or its session was archived. */
	obj({ kind: lit("closed"), at: EpochMs }),
]);
export type TodoState = Static<typeof TodoState>;

/** `machine` by its name. */
export const COMMAND = { command: str(), machine: str(), folder: str(), sees: Sees };
/** As its readers see it; `nobody`: a plugin asked, and no agent gets anything. */
export const TodoCommand = obj({ ...COMMAND, sees: oneOf("ending", "output", "nobody") });
export type TodoCommand = Static<typeof TodoCommand>;

/** The most characters of what somebody writes to the agent as they end it. */
export const WORDS_MAX = 10_000;

/** The most characters of a message for another chat. */
export const MESSAGE_MAX = 10_000;

export const TodoView = obj({
	title: str(),
	why: str(),
	run: union([TodoCommand, nul()]),
	/** Words for another chat. `chat`: its session, for those asked alone: they could write there as they were asked. */
	message: union([obj({ text: str(), chat: union([SessionId, nul()]) }), nul()]),
	/** Those it was sent to, by name. */
	to: arr(str()),
	state: TodoState,
	/** Whether the reader may run its command now, and say that it is done or dismiss it. */
	mayRun: bool(),
	mayEnd: bool(),
	/** Whether the terminal is the reader's own: they opened it. */
	mine: bool(),
	/** Only for people to read or do: nobody waits for it, and its end wakes nobody. */
	note: bool(),
});
export type TodoView = Static<typeof TodoView>;

const Size = { cols: int({ min: 1, max: 1000 }), rows: int({ min: 1, max: 1000 }) };

/** The most of a terminal's output that one read answers, in bytes. */
export const READ_BYTES = 256 * 1024;

/** What somebody has to do in session `session`, for everybody who may read its chat. */
export const Todo = askPlugin.remote("todo", {
	version: 4, // a note, a to-do done without waking the agent, and words to it
	params: { session: SessionId, todo: TodoId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { view: TodoView },
	methods: {
		/**
		 * Runs the command in a new terminal of the caller's, in the place their card shows; not `yours` where somebody else
		 * was first, or the place is another one by now.
		 */
		run: method(obj({ ...Size, machine: str(), folder: str() }), obj({ yours: bool() })),
		/** `quiet`: the agent isn't told. `words`: theirs to the agent. */
		done: method(obj({ quiet: opt(bool()), words: opt(str({ max: WORDS_MAX })) })),
		dismiss: method(obj({ words: opt(str({ max: WORDS_MAX })) })),
		/** For whoever opened the terminal: its output from `from` on, once there is some, for some seconds. */
		read: method(obj({ from: int({ min: 0 }) }), obj({ from: int(), bytes: bytes(), ended: bool() })),
		type: method(obj({ keys: str({ max: 64 * 1024 }) })),
		resize: method(obj(Size)),
		/** Ends the command. */
		stop: method(obj({})),
	},
});

const Input = obj({ session: SessionId, title: str(), command: opt(str()) });
const request = {
	version: 1,
	input: Input,
	answer: obj({}),
	raisedBy: "agents",
	workerRaise: true,
	// The agent hears of the end in the plugin's own words.
	notice: false,
	describe: ({ title }: Static<typeof Input>) => title,
	lasts: 90 * 86_400_000,
} as const;

/** A command to run: only an Editor can have a terminal. */
export const RunRequest = askPlugin.request("run", {
	...request,
	answeredBy: { atLeast: editor },
	title: todoMessages.message("runTitle"),
});
/** The same asked by a plugin, not by an agent: it stands in the Inbox alone, and no agent waits for it. */
export const PluginRunRequest = askPlugin.request("plugin-run", {
	...request,
	answeredBy: { atLeast: editor },
	title: todoMessages.message("runTitle"),
});
/** Something to do without a command. */
export const DoRequest = askPlugin.request("do", {
	...request,
	answeredBy: { atLeast: participant },
	title: todoMessages.message("doTitle"),
});

/** A note: only for people to read or do, and no agent waits for it. */
export const NoteRequest = askPlugin.request("note", {
	...request,
	answeredBy: { atLeast: participant },
	title: todoMessages.message("noteTitle"),
});

/** What its end leaves in the transcript, which wakes the agent. */
export type TodoEndData = {
	readonly todo: TodoId;
	readonly title: string;
	readonly state: TodoState;
	/** The end of what the command showed, where the agent gets it. */
	readonly output?: string;
};
export const TodoEndEntry = askPlugin.entry<TodoEndData>("todo-end");
