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
/** A session's agent, and the person it acted for (`null`: nobody, or another session's agent). */
const Agent = obj({
	kind: lit("agent"),
	session: SessionId,
	name: str(),
	asker: union([obj({ person: PersonId, name: str() }), nul()]),
});
export const Actor = union([Person, Agent]);
export type Actor = Static<typeof Actor>;

/** Who set an automation; for a plugin's, on whose behalf (`null`: the plugin's own, as trusted server code). */
export const By = union([Person, Agent, obj({ kind: lit("plugin"), name: str(), for: union([Actor, nul()]) })]);
export type By = Static<typeof By>;

/** `done`: it fired and won't again. */
export const State = oneOf("on", "paused", "done");
export type State = Static<typeof State>;

/** Why it paused by itself: its session is archived, whoever set it lost the right to, or the session it waits for went. */
export const Problem = oneOf("none", "archived", "right", "watched");
export type Problem = Static<typeof Problem>;

const AUTOMATION = {
	automation: AutomationId,
	/** The session it sends to, and its name. */
	session: SessionId,
	sessionName: str(),
	name: Name,
	text: Text,
	schedule: Schedule,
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

/** An automation for one reader, with what their role lets them do. The server checks each call again. */
export const Shown = obj({ ...AUTOMATION, mayUse: bool(), mayRemove: bool() });
export type Shown = Static<typeof Shown>;

/** The person an agent acts for, as its session's worker read it from the transcript. */
const Asker = { asker: opt(PersonId) };
const One = { automation: AutomationId };

/**
 * A place's automations: one per place, the nearest applies. The ticks open the list; what a caller may do with one
 * automation is decided by their role at the session it sends to (`rights.ts`), at each call and at each fire.
 */
export const ScheduleKind = automationsPlugin.thing("schedule", {
	version: 2,
	make: { atLeast: editor, for: "people" },
	override: true,
	state: {
		/** For people: those of sessions the reader has a role in, and those that run on the reader's right. */
		automations: whileFollowed(arr(Shown)),
	},
	methods: {
		/** For agents: those both they and the person they act for may see. */
		list: method(obj(Asker), arr(Automation)),
		/** The same `call` again answers the automation it made. */
		create: method(
			obj({
				session: SessionId,
				name: Name,
				text: Text,
				schedule: Schedule,
				call: str({ min: 1, max: 200 }),
				...Asker,
			}),
			Automation,
		),
		update: method(obj({ ...One, name: opt(Name), text: opt(Text), schedule: opt(Schedule), ...Asker }), Automation),
		pause: method(obj({ ...One, ...Asker }), Automation),
		resume: method(obj({ ...One, ...Asker }), Automation),
		/** Sends it now, beside its schedule. */
		run: method(obj({ ...One, ...Asker }), Automation),
		remove: method(obj({ ...One, ...Asker })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["automations", "list"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "create", "update", "pause", "resume", "run", "remove"],
			atLeast: participant,
		},
	},
	input: obj({}),
});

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
 * agent sets up because of it runs on theirs too (`null`: on no person's). `bySelf`: it has @ultimate compact its full
 * context, and the page says so in the reader's language.
 */
export type FiredData = { automation: string; name: string; text: string; person: PersonId | null; bySelf?: true };
export const Fired = automationsPlugin.entry<FiredData>("fired");
