// A project's specialists as other code sees them (`ultimate.specialists.specialists`): agents that use what was built there, each
// from one landed file, their chats and what they remember. Data only, for any host.
import {
	arr,
	type Brand,
	bool,
	editor,
	type IdOf,
	int,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type PersonId,
	participant,
	SessionId,
	type Static,
	str,
	union,
	unknown,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { FAMILY_NAMES } from "../agent/contract.families.ts";
import { Memory, MemoryLine } from "../agent/contract.ts";
import { messages } from "./messages.ts";
import { specialistsPlugin } from "./plugin.ts";

/** Its file's name, without the ending: what it is known by for good. */
export type SpecialistId = Brand<string, "ultimate.specialists.specialist">;
export const SpecialistId = str<SpecialistId>();

/** The signs a file can name (`signs.tsx` draws them). */
export const SIGNS = [
	"star",
	"pen",
	"film",
	"cube",
	"game",
	"music",
	"camera",
	"book",
	"chart",
	"code",
	"globe",
	"wrench",
] as const;
export const Sign = oneOf(...SIGNS);
export type Sign = Static<typeof Sign>;

/** A sentence in the page's languages. */
const Words = obj({ en: str(), de: str() });

const Family = union([oneOf(...FAMILY_NAMES), nul()]);

/** What a file says. */
export const Definition = obj({
	/** As people read it. */
	name: str(),
	description: str(),
	sign: Sign,
	/** The model family its chats start on; `null`: what new sessions of the project start with. */
	family: Family,
	skills: arr(str()),
	/** Of `read`, `bash`, `write` and `edit`. */
	files: arr(str()),
	/** The tool groups and single tools beside those, by the name agents see. */
	tools: arr(str()),
	/** The folders `write` and `edit` may change and its commits take from, from the repository's top. */
	writes: arr(str()),
	text: str(),
});
export type Definition = Static<typeof Definition>;

/** One as people see it, without its text. */
export const Specialist = obj({
	id: SpecialistId,
	/** Its last good version; `null`: its file was never without a fault. */
	is: union([
		obj({
			name: str(),
			description: str(),
			sign: Sign,
			family: Family,
			skills: arr(str()),
			files: arr(str()),
			tools: arr(str()),
			writes: arr(str()),
		}),
		nul(),
	]),
	/** Why its file, as it landed last, counts for nothing. */
	fault: union([Words, nul()]),
	/** Its file is not in the repository any more: its chats and its memory stay. */
	gone: bool(),
	/** Its chats, the newest first: those the reader may open. */
	chats: arr(SessionId),
});
export type Specialist = Static<typeof Specialist>;

/** What a chat's own agent is told and held to. */
export const Mine = obj({
	id: SpecialistId,
	is: Definition,
	gone: bool(),
	/** The repository's folder, which `writes` starts from; empty: there is none now. */
	folder: str(),
});
export type Mine = Static<typeof Mine>;

/** What an agent notes: `applied` in `ultimate.agent` checks each op, so a refusal names it. */
const Ops = arr(unknown(), { min: 1 });

export const WISH_MAX = 8_000;
export const FileName = str({ min: 1, max: 1_000 });
export const Message = str({ min: 1, max: 2_000 });

/** One per project that has any, made by the plugin alone. */
const SpecialistsKindV1 = specialistsPlugin.thing("specialists", {
	version: 1,
	override: true,
	state: {
		/** By name. Whoever holds the thing at one of their chats, as its guest does, gets that one alone. */
		specialists: arr(Specialist),
		/** What each remembers, by its id, for people at the project; `null` for everybody else. */
		memories: union([map(arr(MemoryLine)), nul()]),
		/** For the agents of one of their chats; `null` for every other session's. */
		mine: union([Mine, nul()]),
	},
	methods: {
		/** A new chat with `id` in the caller's name, or their last one if nobody wrote in it yet. `called`: its name until then. */
		start: method(obj({ id: SpecialistId, called: str({ min: 1, max: 60 }) }), obj({ session: SessionId })),
		/** Its text, as it landed. */
		text: method(obj({ id: SpecialistId }), str()),
		/** Its memories of `slugs` in full; an unknown one is left out. */
		readMemories: method(obj({ id: SpecialistId, slugs: arr(str(), { max: 150 }) }), arr(Memory)),
		forget: method(obj({ id: SpecialistId, slug: str() })),
		/** What `id` remembers, its lines and `slugs` in full: for its own chats and the project's @ultimate. */
		recall: method(
			obj({ id: SpecialistId, slugs: arr(str(), { max: 150 }) }),
			obj({ index: arr(MemoryLine), memories: arr(Memory) }),
		),
		/** For its chats alone, as those below. */
		remember: method(obj({ ops: Ops }), obj({ done: str() })),
		/** Asks the project's @ultimate for something. `call` names the tool call: the same one again asks once. */
		wish: method(obj({ text: str({ min: 1, max: WISH_MAX }), call: str({ min: 1, max: 200 }) })),
		/** What isn't committed in its folders, and whether this chat made it so. */
		open: method(obj({}), arr(obj({ path: str(), mine: bool() }))),
		/** Which files there are deleted before a tool runs, but for those this chat deleted. */
		gone: method(obj({}), arr(str())),
		/**
		 * A tool of the chat ran from `since` on (microseconds): what changed there meanwhile is this chat's, but for what another chat claimed. `path`:
		 * the one file it wrote; `gone`: what was deleted before, `null` where that isn't known, and then nothing deleted is claimed.
		 */
		claim: method(obj({ since: int(), path: opt(str()), gone: union([arr(str()), nul()]) })),
		commit: method(
			obj({ files: arr(FileName, { min: 1, max: 500 }), message: Message }),
			obj({ commit: str(), files: arr(str()) }),
		),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["specialists"], atLeast: viewer },
		memory: {
			label: messages.message("tickMemory"),
			for: "people",
			gives: ["memories", "readMemories"],
			atLeast: participant,
		},
		// Making a session asks for the same rung.
		use: { label: messages.message("tickUse"), for: "people", gives: ["read", "start"], atLeast: editor },
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["memory", "text", "forget"],
			atLeast: editor,
		},
		work: {
			label: messages.message("tickWork"),
			for: "agents",
			gives: ["read", "mine", "recall", "remember", "wish", "open", "gone", "claim", "commit"],
			atLeast: participant,
		},
	},
	input: obj({}),
});

export const ASKED_MAX = 8_000;

/** Version 2: a chat asks another specialist of the project. */
const SpecialistsKindV2 = SpecialistsKindV1.evolve(
	(e) =>
		e
			/**
			 * Asks specialist `id` in its chat about `subject`, a new one where none will do, in the asking agent's name: a specialist's chat,
			 * or the project's @ultimate. `call` names the
			 * tool call: whose words its run answers decides whether it may, and the same one again asks once. Its answer comes back by itself.
			 */
			.addMethod(
				"ask",
				obj({
					id: SpecialistId,
					subject: str({ min: 1, max: 200 }),
					text: str({ min: 1, max: ASKED_MAX }),
					call: int(),
				}),
				obj({ session: SessionId, name: str() }),
			)
			.addTick("others", { label: messages.message("tickAsk"), gives: ["ask"] }),
	{ for: { others: "agents" }, atLeast: { others: participant } },
);

/** Version 3: a wish says whether it quotes a person, whose words are refused where they have to stay. */
const SpecialistsKindV3 = SpecialistsKindV2.evolve((e) =>
	e.args("wish", obj({ text: str({ min: 1, max: WISH_MAX }), quoted: bool(), call: str({ min: 1, max: 200 }) })),
);

/** Version 4: the model each one's new chats start on, set by people of the project in place of its file's family. */
const SpecialistsKindV4 = SpecialistsKindV3.evolve(
	(e) =>
		e
			/** Those set, by its id: for whoever sees all of the project's, else none. */
			.addState("models", map(ModelChoice))
			/** `null`: its file's family again. */
			.addMethod("setModel", obj({ id: SpecialistId, model: union([ModelChoice, nul()]) }), nul())
			.addTick("choose", { label: messages.message("tickModels"), gives: ["read", "setModel"] }),
	{ for: { choose: "people" }, atLeast: { choose: editor } },
);

/** Version 5: those a plugin supplies in place of a file, by its id: the plugin's name. For whoever sees them. */
export const SpecialistsKind = SpecialistsKindV4.evolve((e) => e.addState("by", map(str())));
export type SpecialistsId = IdOf<typeof SpecialistsKind>;

/** Of the state `by`: the plugin that supplies `id`; none for a file. Its own key alone: a file may be called `constructor.md`. */
export const supplierOf = (by: Readonly<Record<string, string>>, id: string): string | undefined =>
	Object.hasOwn(by, id) ? by[id] : undefined;
export const SpecialistsId = str<SpecialistsId>();
export const SpecialistsView = specialistsPlugin.view("specialists");

/** What a specialist asked of @ultimate, in @ultimate's chat. Never the chat's name: a Private one's is often its first message. */
export type WishData = {
	readonly session: SessionId;
	readonly id: SpecialistId;
	readonly name: string;
	readonly text: string;
};
export const Wish = specialistsPlugin.entry<WishData>("wish");

/**
 * What a specialist asked another one, in the chat it asked: the asking one's chat is named only to who may open it. `people`:
 * the project's @ultimate asked, for these people, the first one's message first; `id` is empty then.
 */
export type AskedData = {
	readonly from: SessionId;
	readonly id: SpecialistId;
	readonly name: string;
	readonly subject: string;
	readonly text: string;
	readonly people?: PersonId[];
};
export const Asked = specialistsPlugin.entry<AskedData>("asked");

/**
 * What came of it, in the asking chat. `asks`: it asked people there something with a card (`said` its first sentence), whose
 * answer is followed; `talked`: somebody wrote there before the card was answered, so nothing more is followed; `failed`, `stopped`,
 * `archived`, `gone`: no answer; `unclear`: it ended, and no answer can be told for certain.
 */
export type AnswerEnd = "answered" | "asks" | "talked" | "failed" | "stopped" | "archived" | "gone" | "unclear";
export type AnswerData = {
	readonly to: SessionId;
	readonly id: SpecialistId;
	readonly name: string;
	readonly subject: string;
	readonly end: AnswerEnd;
	readonly said: string;
	/** `said` is only its start. */
	readonly cut?: true;
	/** What it said stays in its chat, which is Private now or closed to somebody who reads the asking one. */
	readonly closed?: true;
};
export const Answer = specialistsPlugin.entry<AnswerData>("answer");
