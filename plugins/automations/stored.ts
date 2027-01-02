// What the plugin's store offers the rest of its server code (`store.ts` serves it). It checks no caller.
import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	nul,
	obj,
	opt,
	PersonId,
	queries,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import {
	Attempt,
	Automation,
	AutomationId,
	By,
	Fullness,
	LookInput,
	Name,
	NewsTo,
	Run,
	ScheduleId,
	Text,
} from "./contract.ts";
import { automationsPlugin } from "./plugin.ts";
import { Schedule } from "./schedule.ts";

const ID = { automation: AutomationId };
const One = obj(ID);
const OrNone = union([Automation, nul()]);
const MADE = {
	list: ScheduleId,
	key: str(),
	session: SessionId,
	sessionName: str(),
	name: Name,
	text: Text,
	schedule: Schedule,
	look: opt(LookInput),
	by: By,
};
const Made = obj(MADE);
/** What a plugin gives `ensure`: no script, as its look is its own code. */
const { look: _script, ...ENSURED } = MADE;
export type Made = Static<typeof Made>;
/** An automation with the list it is in. */
const Listed = obj({ list: ScheduleId, automation: Automation });
export type Listed = Static<typeof Listed>;

/** A look by plugin `plugin`'s own code, for its key `key` (`OwnLooks`). */
const OwnLook = obj({ plugin: str(), key: str(), rule: str(), to: NewsTo });
export type OwnLook = Static<typeof OwnLook>;

/** A bar that is shown. */
const BarRow = obj({ automation: AutomationId, fullness: Fullness, bySelfAt: union([EpochMs, nul()]) });

export const AutomationsStore = automationsPlugin.local("store", {
	version: 7, // `wakes`
	params: {},
	members: {
		automations: queries(Automation, { ofList: obj({ list: ScheduleId }) }),
		bars: queries(BarRow, { of: obj({ session: SessionId }) }),
		/** Those that send something and are on or paused by themselves, of every list, the next first; at most `limit`. */
		everywhere: method(obj({ limit: int({ min: 1 }) }), arr(Automation)),
		/** Whether one that is on will send its text to `session` (`Automations.wakes`). */
		wakes: method(obj({ session: SessionId }), bool()),
		one: method(One, union([Listed, nul()])),
		byKey: method(obj({ key: str() }), union([Listed, nul()])),
		/** The one of this key, made if there is none; `null` when its list is full. */
		make: method(Made, OrNone),
		/**
		 * Makes the one of this key, or brings it in line (`Automations.ensure`); `null` when its list is full. Without `own`
		 * one that looked with a plugin's code sends its text from now on.
		 */
		ensure: method(obj({ ...ENSURED, bar: opt(bool()), paused: opt(bool()), own: opt(OwnLook) }), OrNone),
		/** Changes what is given; `by` is who it runs for from now on. `null`: gone. */
		update: method(
			obj({
				...ID,
				name: opt(Name),
				text: opt(Text),
				schedule: opt(Schedule),
				/** `null`: from now on it only sends its text. A new script looks at once. */
				look: opt(union([LookInput, nul()])),
				startOver: opt(bool()),
				by: By,
			}),
			OrNone,
		),
		runs: method(obj({ ...ID, before: opt(int()) }), obj({ runs: arr(Run), more: bool() })),
		/** Empty: it has none. */
		script: method(One, str()),
		/** Runs a script of `by` once for `session`, keeping nothing; `null`: they may not. */
		attempt: method(obj({ session: SessionId, look: LookInput, seen: str(), by: By }), union([Attempt, nul()])),
		pause: method(One, OrNone),
		/** One that is done stays so. */
		resume: method(obj({ ...ID, by: By }), OrNone),
		/** Fires it now, beside its schedule. */
		run: method(One, OrNone),
		remove: method(One),
		/** How full the context of `session` is now: fires what watches it, or shows its bar. */
		measured: method(obj({ session: SessionId, fullness: Fullness })),
		/** Takes a bar away, and sends `text` as the person's message if there is one; nothing if it is gone already. */
		press: method(obj({ ...ID, person: PersonId, name: str(), text: union([str(), nul()]) })),
		/** Somebody types in `session` right now. */
		typing: method(obj({ session: SessionId })),
		/** A session was deleted: its automations go, and those waiting for its answer pause. */
		forget: method(obj({ session: SessionId })),
		/** A session may have moved: its automations belong in `list` now. */
		rehome: method(obj({ session: SessionId, list: ScheduleId })),
		empty: method(obj({ list: ScheduleId })),
	},
});
