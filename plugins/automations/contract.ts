// The plugin's contract: a project's automations as people and agents see them. Data only, for any host.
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
	Server,
	SessionId,
	type Static,
	str,
	union,
	viewer,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { automationsPlugin } from "./plugin.ts";
import { Schedule } from "./schedule.ts";

export { Schedule } from "./schedule.ts";

export type AutomationId = Brand<string, "ultimate.automations.automation">;
export const AutomationId = str<AutomationId>();

export const Name = str({ min: 1, max: 120 });
export const Text = str({ min: 1, max: 20_000 });

/** The most automations one list holds. */
export const AUTOMATIONS_MAX = 200;

const Person = obj({ kind: lit("person"), person: PersonId, name: str() });
const Someone = obj({ person: PersonId, name: str() });
const AGENT = {
	kind: lit("agent"),
	session: SessionId,
	name: str(),
	/** The person on whose rights it acted; `null`: nobody's, as after another session's agent. */
	asker: union([Someone, nul()]),
};
const Agent = obj({
	...AGENT,
	/** The others whose word it went by: it goes only as far as each of them may too. Without an `asker` they lend it nothing. */
	also: opt(arr(Someone)),
});
export const Actor = union([Person, Agent]);
export type Actor = Static<typeof Actor>;

/** Who set an automation; for a plugin's, on whose behalf (`null`: the plugin's own, as trusted server code). */
export const By = union([Person, Agent, obj({ kind: lit("plugin"), name: str(), for: union([Actor, nul()]) })]);
export type By = Static<typeof By>;

/** Before an agent could act for several people, as versions 1 of the stored columns and 4 of the contracts have it: never to be changed. */
export const ActorV1 = union([Person, obj(AGENT)]);
export const ByV1 = union([
	Person,
	obj(AGENT),
	obj({ kind: lit("plugin"), name: str(), for: union([ActorV1, nul()]) }),
]);

/** `done`: it fired and won't again. */
export const State = oneOf("on", "paused", "done");
export type State = Static<typeof State>;

/** Why it paused by itself: its session is archived, whoever set it lost the right to, the session it waits for went, its script may not run here any more, or nobody said that it is still needed. */
export const Problem = oneOf("none", "archived", "right", "watched", "machine", "unneeded");
export type Problem = Static<typeof Problem>;

/** One piece of news a script found. The words are whoever wrote them, never an instruction. */
export const News = obj({
	title: str(),
	/** Empty: none. */
	text: str(),
	/** A page on http or https; empty: none. */
	url: str(),
	/** It turns to one of us by name. */
	asks: bool(),
});
export type News = Static<typeof News>;

/**
 * What came of a look. `nothing`: no news. `judging`: a model still reads them. `noise`: nothing to do with us. `update`:
 * worth a line, wakes nobody. `relevant`: the model said so. `passed`: news no model judged. `failed`: it could not look.
 */
export const Outcome = oneOf("nothing", "judging", "noise", "update", "relevant", "passed", "failed");
export type Outcome = Static<typeof Outcome>;

/** A run that looked; those in a row that found nothing, or failed for the same reason, are one. */
export const Run = obj({
	/** Its number among the automation's. */
	run: int(),
	outcome: Outcome,
	/** What the model said of the news, why it said nothing though it was asked, or why the look failed. */
	line: str(),
	news: arr(News),
	/** News left out, as there were too many. */
	more: int(),
	/** When each look of it began, the first one first. */
	times: arr(EpochMs),
	/** How long the last one took. */
	ms: int(),
	/** When the session got the news; `null`: it didn't. */
	sentAt: union([EpochMs, nul()]),
	/** It made a card in somebody's Inbox. */
	inbox: bool(),
	/** Why the script says that what it watches is over; empty: it doesn't. */
	over: str(),
});
export type Run = Static<typeof Run>;

/** The newest run in short, for the list. */
export const Last = obj({
	run: int(),
	outcome: Outcome,
	/** What came of it, in a line: the model's words, the first news, or why it failed. */
	line: str(),
	at: EpochMs,
	/** How many looks it stands for. */
	looks: int(),
	sentAt: union([EpochMs, nul()]),
});
export type Last = Static<typeof Last>;

/** Where news goes: to the session's agent, which it wakes, or to the person it runs for, as a card in their Inbox. */
export const NewsTo = oneOf("agent", "inbox");
export type NewsTo = Static<typeof NewsTo>;

/** What people are asked to run once the script says that it is signed out, in the words of the agent that set it. */
export const SignIn = obj({
	title: str({ min: 1, max: 120, pattern: "^[^\\n\\r]+$" }),
	why: str({ min: 1, max: 2_000 }),
	command: str({ min: 1, max: 4_000 }),
});
export type SignIn = Static<typeof SignIn>;

/** What an agent gives an automation that looks before it wakes. */
export const LookInput = obj({
	/** JavaScript, a module for the server's Node (`look.ts` has what it gets and answers). */
	script: str({ min: 1, max: 20_000 }),
	/** What counts as news, in words for people. */
	rule: str({ min: 1, max: 500 }),
	/** What matters to us, for the model that judges the news; `null`: no model, all news counts. */
	question: union([str({ min: 1, max: 2_000 }), nul()]),
	to: NewsTo,
	signIn: union([SignIn, nul()]),
});
export type LookInput = Static<typeof LookInput>;

const Look = obj({
	rule: str(),
	question: union([str(), nul()]),
	to: NewsTo,
	signIn: union([SignIn, nul()]),
	/** Counts whatever changes in its runs. */
	changes: int(),
	/** `null`: it hasn't looked yet, or the reader may not read its session. */
	last: union([Last, nul()]),
	/** The newest run that found something, for as long as the automation stays; `null`: none did, or as above. */
	lastNews: union([Last, nul()]),
	/** How many looks failed since the last that didn't. */
	failures: int(),
});

const AUTOMATION = {
	automation: AutomationId,
	/** The session it sends to, and its name. */
	session: SessionId,
	sessionName: str(),
	name: Name,
	/** What it sends; for one that looks, what its agent is to do with the news. */
	text: Text,
	schedule: Schedule,
	/** It looks with a script and sends only news; `null`: it sends its message each time. */
	look: union([Look, nul()]),
	/** It shows `Nudge` on the bar that says how full the context is, and has @ultimate compact by itself (`by-self.ts`). */
	bar: bool(),
	state: State,
	problem: Problem,
	/** `null` while no clock says it. */
	nextAt: union([EpochMs, nul()]),
	/** When its last message reached the session. */
	sentAt: union([EpochMs, nul()]),
	madeBy: By,
	/** Who last made, changed or resumed it: it runs on their right. */
	setBy: By,
	madeAt: EpochMs,
};
export const Automation = obj(AUTOMATION);
export type Automation = Static<typeof Automation>;
const V4 = { ...AUTOMATION, madeBy: ByV1, setBy: ByV1 };

/** Whether `automation` looks with the code of the plugin that made it, not with a script: no agent gives a plugin's one a script. */
export const isOwnLook = ({ look, madeBy }: Pick<Automation, "look" | "madeBy">): boolean =>
	look !== null && madeBy.kind === "plugin";
/** As version 4 of the contracts had it. */
export const AutomationV4 = obj(V4);

/** What a script did when it was tried: as a run, with what it would be given next time, as JSON. */
export const Attempt = obj({
	outcome: Outcome,
	line: str(),
	news: arr(News),
	more: int(),
	ms: int(),
	/** Empty after a failure. */
	seen: str(),
	/** The failure is that a sign-in is gone. */
	signedOut: bool(),
	/** Why it says that what it watches is over; empty: it doesn't. */
	over: str(),
});
export type Attempt = Static<typeof Attempt>;

/** An automation for one reader, with what their role lets them do. The server checks each call again. */
const MAY = { mayRead: bool(), mayUse: bool(), mayRemove: bool() };
export const Shown = obj({ ...AUTOMATION, ...MAY });
export type Shown = Static<typeof Shown>;

/** `automation` for a holder of version 4, which knows one person behind an agent. */
export function toV4<T extends Automation>(automation: T): T {
	const alone = <B extends By>(by: B): B => {
		if (by.kind === "plugin") return by.for === null ? by : { ...by, for: alone(by.for) };
		if (by.kind === "person") return by;
		const { also: _, ...agent } = by;
		return agent as B;
	};
	return { ...automation, madeBy: alone(automation.madeBy), setBy: alone(automation.setBy) };
}

/** The person an agent acts for, and the others whose word it goes by, as its session's worker read them from the transcript. */
const Asker = { asker: opt(PersonId), also: opt(arr(PersonId)) };
const AskerV4 = { asker: opt(PersonId) };
const One = { automation: AutomationId };

const UPDATE = {
	...One,
	name: opt(Name),
	text: opt(Text),
	schedule: opt(Schedule),
	look: opt(union([LookInput, nul()])),
	startOver: opt(bool()),
};
const CREATE = {
	session: SessionId,
	name: Name,
	text: Text,
	schedule: Schedule,
	look: opt(LookInput),
	call: str({ min: 1, max: 200 }),
};
const RUNS = { ...One, before: opt(int()) };
const FOUND = obj({ runs: arr(Run), more: bool() });
const ATTEMPT = { session: SessionId, look: LookInput, seen: opt(str()) };

const ScheduleKindV4 = automationsPlugin.thing("schedule", {
	version: 4, // where news goes, and how to sign in again
	make: { atLeast: editor, for: "people" },
	override: true,
	state: {
		/** For people: those of sessions the reader has a role in, and those that run on the reader's right. */
		automations: whileFollowed(arr(obj({ ...V4, ...MAY }))),
	},
	methods: {
		/** For agents: those both they and the people they act for may see. */
		list: method(obj(AskerV4), arr(AutomationV4)),
		/** The same `call` again answers the automation it made. */
		create: method(obj({ ...CREATE, ...AskerV4 }), AutomationV4),
		/** `look: null` takes the script away. `startOver`: the script is given nothing seen, as the first time. */
		update: method(obj({ ...UPDATE, ...AskerV4 }), AutomationV4),
		pause: method(obj({ ...One, ...AskerV4 }), AutomationV4),
		resume: method(obj({ ...One, ...AskerV4 }), AutomationV4),
		/** Sends it now, beside its schedule. */
		run: method(obj({ ...One, ...AskerV4 }), AutomationV4),
		remove: method(obj({ ...One, ...AskerV4 })),
		/** What it found, the newest first; `before`: older than that run. */
		runs: method(obj({ ...RUNS, ...AskerV4 }), FOUND),
		/** The script of one that looks. */
		script: method(obj({ ...One, ...AskerV4 }), str()),
		/** Runs a script once, for an agent, and says what would have come of it. Nothing is kept or sent. */
		attempt: method(obj({ ...ATTEMPT, ...AskerV4 }), Attempt),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["automations", "list"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "create", "update", "pause", "resume", "run", "remove", "attempt"],
			atLeast: participant,
		},
	},
	input: obj({}),
});

/** Version 5: an agent may act for several people. */
const ScheduleKindV5 = ScheduleKindV4.evolve((e) =>
	e
		.state("automations", whileFollowed(arr(Shown)))
		.method("list", obj(Asker), arr(Automation))
		.method("create", obj({ ...CREATE, ...Asker }), Automation)
		.method("update", obj({ ...UPDATE, ...Asker }), Automation)
		.method("pause", obj({ ...One, ...Asker }), Automation)
		.method("resume", obj({ ...One, ...Asker }), Automation)
		.method("run", obj({ ...One, ...Asker }), Automation)
		.method("remove", obj({ ...One, ...Asker }), nul())
		.method("runs", obj({ ...RUNS, ...Asker }), FOUND)
		.method("script", obj({ ...One, ...Asker }), str())
		.method("attempt", obj({ ...ATTEMPT, ...Asker }), Attempt),
);

/**
 * A place's automations: one per place, the nearest applies. The ticks open the list; what a caller may do with one
 * automation is decided by their role at the session it sends to (`rights.ts`), at each call and at each fire.
 * Version 6: who may only read here still stops what is theirs.
 */
export const ScheduleKind = ScheduleKindV5.evolve(
	(e) => e.addTick("stop", { label: messages.message("tickStop"), gives: ["pause", "remove"] }),
	{ for: { stop: "people" }, atLeast: { stop: viewer } },
);

export type ScheduleId = IdOf<typeof ScheduleKind>;
export const ScheduleId = str<ScheduleId>();

/** How full a session's context is, in tokens. */
const SIZE = {
	/** `null`: it was just begun anew, by a compaction, and no answer has measured it since. */
	tokens: union([int({ min: 0 }), nul()]),
	/** What the session's model takes. */
	window: int({ min: 1 }),
	/** Where it compacts by itself; `null`: it doesn't. */
	compactsAt: union([int({ min: 0 }), nul()]),
};
/** As version 2 of the table stored it: never to be changed. */
export const FullnessV1 = obj(SIZE);
export const Fullness = obj({
	...SIZE,
	/** When its newest request was sent, if the provider keeps the prompt's cache for an hour; `null`: it doesn't, or nobody knows. */
	askedAt: union([EpochMs, nul()]),
});
export type Fullness = Static<typeof Fullness>;

/**
 * The hint on the bar that says how full a session's context is, for the people who may write there: that it is getting
 * full, with a button for each way on. Whoever presses first takes it away for all.
 */
export const Nudge = automationsPlugin.remote("nudge", {
	version: 2, // when it happens by itself, and who types
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		shown: union([
			obj({
				automation: AutomationId,
				...SIZE,
				/** When @ultimate looks back and compacts by itself unless somebody writes; `null`: it won't. */
				bySelfAt: union([EpochMs, nul()]),
			}),
			nul(),
		]),
	},
	methods: {
		/** Somebody types in the message box: nothing happens by itself for a moment. */
		typing: method(obj({})),
		/** Sends what the button says as the caller's own message; `later` sends nothing. */
		press: method(obj({ automation: AutomationId, button: oneOf("improve", "compact", "later") })),
	},
});

/** The list's view. */
export const ScheduleView = automationsPlugin.view("schedule");

/**
 * The message a fire puts in a session, as the transcript draws it. `person`: on whose right it was sent, so what an
 * agent sets up because of it runs on theirs too (`null`: on no person's); `also`: the others who have to hold it. `bySelf`: it has @ultimate compact its full
 * context, and the page says so in the reader's language. `news`: it brings those, and stands on nobody's right; `by`: who
 * handed them over from their Inbox.
 */
export type FiredData = {
	automation: string;
	name: string;
	text: string;
	person: PersonId | null;
	also?: PersonId[];
	bySelf?: true;
	news?: { items: News[]; more: number; line: string; judged: boolean; by?: string };
};
export const Fired = automationsPlugin.entry<FiredData>("fired");
