// What the parts of the store compute from an automation's row alone: its columns while it waits or rests, a new one, and
// the `Automation` the rest of the plugin is told.
import { isDeepStrictEqual } from "node:util";
import { type EpochMs, epochNow, epochOf, uuidv7 } from "@earendil-works/pi-roam/v1";
import { NUDGE_TEXT } from "./by-self.ts";
import type { Automation, AutomationId, By } from "./contract.ts";
import { peopleOf, personOf } from "./rights.ts";
import { nextOf, type Schedule, ScheduleError } from "./schedule.ts";
import { NEVER, NONE, type Row, type StoredLook } from "./store-tables.ts";
import type { Listed, Made, OwnLook } from "./stored.ts";

/** The columns of `schedule` waiting from `now` on. */
export const armed = (schedule: Schedule, now: number, seen: EpochMs) => ({
	state: "on" as const,
	problem: "none" as const,
	nextAt: nextOf(schedule, now) ?? NEVER,
	watched: schedule.kind === "answer" ? schedule.session : NONE,
	waiting: schedule.kind === "answer" ? 1 : 0,
	seen,
	armed: 1,
});
/** How a plugin's own look is stored. */
export const ownLook = ({ plugin, key, rule, to }: OwnLook): StoredLook => ({
	script: "",
	rule,
	question: null,
	to,
	signIn: null,
	plugin: { name: plugin, key },
});

export const resting = { nextAt: NEVER, waiting: 0, shown: 0 } as const;

export const newRow = ({ by, look, ...made }: Made, seen: EpochMs): Row => {
	const now = epochNow();
	return {
		...made,
		...(look === undefined ? {} : { look: { ...look, plugin: null } }),
		...armed(made.schedule, now, seen),
		automation: uuidv7() as string as AutomationId,
		bar: 0,
		shown: 0,
		fires: 0,
		calledOff: 0,
		sentAt: epochOf(0),
		madeBy: by,
		setBy: by,
		madeAt: now,
		known: "",
		newsOff: 0,
		changes: 0,
		failures: 0,
		quietSince: now,
		neededAskedAt: 0,
		told: 0,
	};
};

/** The columns of `schedule` after its fire planned for `due`: a line may have no further date. */
export function following(schedule: Schedule, now: number, due: number): Partial<Row> {
	try {
		return { nextAt: nextOf(schedule, now, due) ?? NEVER };
	} catch (error) {
		if (error instanceof ScheduleError) return { nextAt: NEVER, state: "done" };
		throw error;
	}
}

/** What `by` changes for a message under way in another's name: it must not arrive in theirs. News is in nobody's. */
export const takenOver = (row: Row, by: By): Partial<Row> =>
	row.look === undefined && !isDeepStrictEqual(standsOn(row.setBy), standsOn(by)) ? { calledOff: row.fires } : {};
const standsOn = (by: By) => [personOf(by), ...peopleOf(by)];

export const listed = (row: Row | undefined): Listed | null =>
	row === undefined ? null : { list: row.list, automation: automationOf(row) };

export function automationOf(row: Row): Automation {
	const { automation, session, sessionName, name, text, schedule, bar, state, problem, nextAt, sentAt } = row;
	const { madeBy, setBy, madeAt, look, last, lastNews, failures, changes } = row;
	return {
		automation,
		session,
		sessionName,
		name,
		// Told as it is now, whatever an earlier version stored.
		text: bar === 1 ? NUDGE_TEXT : text,
		schedule,
		look:
			look === undefined
				? null
				: {
						rule: look.rule,
						question: look.question,
						to: look.to,
						signIn: look.signIn,
						last: last ?? null,
						lastNews: lastNews ?? null,
						failures,
						changes,
					},
		bar: bar === 1,
		state,
		problem,
		nextAt: nextAt === NEVER ? null : nextAt,
		sentAt: sentAt === 0 ? null : sentAt,
		madeBy,
		setBy,
		madeAt,
	};
}
