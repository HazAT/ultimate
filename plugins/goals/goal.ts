// A goal's changes, as pure functions.
import { epochNow, invalid } from "@earendil-works/pi-roam/v1";
import type { Criterion, Goal, Press, Someone, Step } from "./contract.ts";

const TRIES = 3;
export const DECISIONS_MAX = 300;

const wrong = (why: string) => invalid("args", `goals: ${why}`);

/** Whom @ultimate decides for now. */
export const decidesFor = ({ handsOff, end }: Goal) =>
	handsOff === null || handsOff.lost || end !== null ? undefined : handsOff;

/** Whether the open `goal` needs somebody to look at it. */
export const needsPerson = ({ end, waiting, handsOff }: Goal) =>
	end === null && (waiting !== "" || (handsOff !== null && (handsOff.lost || !handsOff.reminded)));

/** Hands-off for `who`, whose reminder is on its way. */
export const awayOf = ({ person, name }: Someone) => ({ person, name, lost: false, reminded: true });

/** `texts` as criteria; one that was there keeps its state. */
export const criteriaOf = (texts: readonly string[], were: readonly Criterion[] = []): Criterion[] =>
	[...new Set(texts)].map((text) => were.find((one) => one.text === text) ?? { text, state: "open", tries: 0 });

/** The open `goal` after `who` pressed. */
export const pressed = (goal: Goal, press: Press, who: Someone): Goal =>
	press.kind === "handsOff"
		? { ...goal, handsOff: press.on ? awayOf(who) : null }
		: { ...goal, waiting: "", end: { outcome: "ended", summary: "", by: who.name, at: epochNow() } };

/** The open `goal` after @ultimate's `step`. */
export function stepped(goal: Goal, step: Step): Goal {
	const criterion = (n: number, next: (one: Criterion) => Partial<Criterion>): Goal => {
		if (n > goal.criteria.length) throw wrong(`there is no criterion ${n}, only ${goal.criteria.length}`);
		return { ...goal, criteria: goal.criteria.map((one, at) => (at === n - 1 ? { ...one, ...next(one) } : one)) };
	};
	switch (step.kind) {
		case "criteria":
			return { ...goal, criteria: criteriaOf(step.criteria, goal.criteria) };
		case "decide": {
			if (goal.decisions.length === DECISIONS_MAX) throw wrong(`a goal holds ${DECISIONS_MAX} decisions`);
			const { question, picked, reason } = step;
			const made = { question, picked, reason, for: decidesFor(goal)?.name ?? "", at: epochNow() };
			return { ...goal, decisions: [...goal.decisions, made] };
		}
		case "met":
			return criterion(step.n, () => ({ state: "met" }));
		case "failed":
			return criterion(step.n, ({ tries }) => ({
				state: tries + 1 >= TRIES ? "blocked" : "open",
				tries: tries + 1,
			}));
		case "pause":
			return { ...goal, waiting: step.reason };
		case "resume":
			return { ...goal, waiting: "" };
		case "finish": {
			const { outcome, summary } = step;
			if (outcome === "met" && (goal.criteria.length === 0 || goal.criteria.some(({ state }) => state !== "met")))
				throw wrong("a goal is met once it has criteria and each of them is met");
			return { ...goal, waiting: "", end: { outcome, summary, by: "", at: epochNow() } };
		}
	}
}
