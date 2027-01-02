// The plugin's contract: a project's goals as people and @ultimate see them. Data only, for any host.
import {
	arr,
	type Brand,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	SessionId,
	type Static,
	str,
	union,
	viewer,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { goalsPlugin } from "./plugin.ts";

export type GoalId = Brand<string, "ultimate.goals.goal">;
export const GoalId = str<GoalId>();

export const Text = str({ min: 1, max: 4_000 });
export const LINE_MAX = 1_000;
export const Line = str({ min: 1, max: LINE_MAX });
export const CRITERIA_MAX = 30;
export const Criteria = arr(Line, { max: CRITERIA_MAX });

/** How often the watchdog of a goal looks, unless its start says otherwise. */
export const WATCH_MS = 10 * 60_000;
const Every = int({ min: 60_000, max: 24 * 3_600_000 });

const PERSON = { person: PersonId, name: str() };
export const Someone = obj(PERSON);
export type Someone = Static<typeof Someone>;

/** `blocked`: three tries at it failed. */
const Criterion = obj({ text: Line, state: oneOf("open", "met", "blocked"), tries: int({ min: 0 }) });
export type Criterion = Static<typeof Criterion>;

const DECISION = { question: Line, picked: Line, reason: Line };
/** `for`: in whose place @ultimate decided, hands-off; empty when it wasn't. */
const Decision = obj({ ...DECISION, for: str(), at: EpochMs });

export const Goal = obj({
	goal: GoalId,
	text: Text,
	/** Who started it, and whether in @ultimate's words. */
	by: Someone,
	proposed: bool(),
	at: EpochMs,
	/** How often its watchdog looks, in ms. */
	every: Every,
	criteria: arr(Criterion),
	decisions: arr(Decision),
	/**
	 * For whom @ultimate decides. `lost`: no longer, because that person lost their right to it. `reminded`: the watchdog
	 * is there; not while `ultimate.automations` is off.
	 */
	handsOff: union([obj({ ...PERSON, lost: bool(), reminded: bool() }), nul()]),
	/** What it waits for a person for; empty when it doesn't. */
	waiting: str(),
	/** `ended`: a person ended it, by name in `by`; otherwise @ultimate did. */
	end: union([obj({ outcome: oneOf("met", "blocked", "ended"), summary: str(), by: str(), at: EpochMs }), nul()]),
});
export type Goal = Static<typeof Goal>;

export const Start = obj({
	text: Text,
	criteria: Criteria,
	handsOff: bool(),
	every: opt(Every),
	/** The words are those @ultimate proposed. */
	proposed: bool(),
	/** The same call again answers the goal it started. */
	call: str({ min: 1, max: 200 }),
});
export type Start = Static<typeof Start>;

/** Hands-off on or off, for the person whose message @ultimate answers. */
const HandsOffAsked = obj({ on: bool(), task: int({ min: 1 }) });
/** The tool that sends it. */
export const HANDS_OFF_TOOL = "hands_off";

/** What @ultimate starts for the person whose message it answers. */
const Asked = obj({
	text: Text,
	criteria: Criteria,
	handsOff: bool(),
	/** The tool call under way: where the server looks up who asked. */
	task: int({ min: 1 }),
});
/** The tool that sends it. */
export const START_TOOL = "start";

/** @ultimate's answer, hands-off, to a question of another session of the project to the person it stands in for. */
export const Answers = arr(union([str(), arr(str(), { min: 1 })]), { min: 1, max: 20 });
export const AskedRequest = str({ min: 1, max: 200 });
export const Answer = obj({ request: AskedRequest, answers: Answers, reason: Line });
export type Answer = Static<typeof Answer>;
/** The tool that sends it. */
export const ANSWER_TOOL = "answer";

/** What a person changes by a press. */
export const Press = union([obj({ kind: lit("handsOff"), on: bool() }), obj({ kind: lit("end") })]);
export type Press = Static<typeof Press>;

/** What @ultimate changes as it works. `n` counts criteria from 1. */
export const Step = union([
	obj({ kind: lit("criteria"), criteria: Criteria }),
	obj({ kind: lit("decide"), ...DECISION }),
	/** `how`: how it was checked, and what that showed. */
	obj({ kind: lit("met"), n: int({ min: 1 }), how: Line }),
	obj({ kind: lit("failed"), n: int({ min: 1 }) }),
	obj({ kind: lit("pause"), reason: Line }),
	obj({ kind: lit("resume") }),
	obj({ kind: lit("finish"), outcome: oneOf("met", "blocked"), summary: str({ min: 1, max: 8_000 }) }),
]);
export type Step = Static<typeof Step>;

/** What a reader's role at @ultimate's session lets them do: `start` a goal and change their own, or `edit` any. */
export const May = oneOf("see", "start", "edit");
export type May = Static<typeof May>;

/** A project's goals, for the people who may read @ultimate's session; `null` for everybody else. */
export const Board = union([obj({ session: SessionId, may: May, goals: arr(Goal) }), nul()]);
export type Board = Static<typeof Board>;

/** Whether the open goal waits for a person: for the reader, or for others because the reader can't help it on. */
export const Waits = oneOf("nobody", "you", "others");
export type Waits = Static<typeof Waits>;

/** One per project. The ticks open it; what a caller may do is decided by their role at @ultimate's session, per call. */
export const GoalsKind = goalsPlugin.thing("goals", {
	version: 5, // `handsOffAsked`, how a criterion was met
	make: { atLeast: editor, for: "people" },
	override: true,
	state: {
		/** For people: the newest goals first; at most one is open. */
		board: whileFollowed(Board),
		/** For people: what a sidebar shows of it, without the goals. */
		waits: whileFollowed(Waits),
		/** For @ultimate's session: the open goal, if any; `null` for every other agent. */
		desk: union([obj({ open: union([Goal, nul()]) }), nul()]),
	},
	methods: {
		/** For signed-in people alone. */
		start: method(Start, Goal),
		press: method(obj({ goal: GoalId, press: Press }), Goal),
		/** For @ultimate's session alone, in the name of the one person its run answers; refused when that isn't certain. */
		startAsked: method(Asked, Goal),
		/** For @ultimate's session alone, in the name of the one person its run answers, as `startAsked`: that person's press. */
		handsOffAsked: method(HandsOffAsked, Goal),
		/** For @ultimate's session alone: on the open goal. */
		step: method(Step, Goal),
		/** For @ultimate's session alone, while the open goal is hands-off: answers a question in that person's place. */
		answer: method(Answer, Goal),
	},
	ticks: {
		read: { label: messages.message("tickRead"), for: "people", gives: ["board", "waits"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			for: "people",
			gives: ["read", "start", "press"],
			atLeast: participant,
		},
		work: {
			label: messages.message("tickWork"),
			for: "agents",
			gives: ["desk", "step", "startAsked", "handsOffAsked", "answer"],
			atLeast: participant,
		},
	},
	input: obj({}),
});
export type GoalsId = IdOf<typeof GoalsKind>;
export const GoalsId = str<GoalsId>();
export const GoalsView = goalsPlugin.view("goals");

/** A goal @ultimate proposes. Whoever answers starts it themselves, by their own call; the answer grants nothing. */
export const Proposal = goalsPlugin.request("proposal", {
	version: 1,
	input: obj({ goals: GoalsId, text: Text, criteria: Criteria }),
	answer: obj({}),
	title: messages.message("proposal"),
	raisedBy: "agents",
	workerRaise: true,
	// The start itself wakes @ultimate.
	notice: false,
	answeredBy: { atLeast: participant },
	describe: ({ text }) => text,
});

/** What a message tells @ultimate of a goal; `handsOn`: people decide again; `lost`: whoever it was hands-off for lost their right to it. */
export const What = oneOf("started", "handsOff", "handsOn", "ended", "lost");
export type What = Static<typeof What>;
/** That message, drawn as the goal's card. */
export type NewsData = { goal: string; what: What };
export const News = goalsPlugin.entry<NewsData>("news");
