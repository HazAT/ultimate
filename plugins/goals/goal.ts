// A goal's changes, as pure functions.
import { epochNow, invalid } from "@earendil-works/pi-roam/v1";
import { type Criterion, type Goal, LINE_MAX, type Press, type Someone, type Step } from "./contract.ts";

const TRIES = 3;
export const DECISIONS_MAX = 300;

const wrong = (why: string) => invalid("args", `goals: ${why}`);

/** Whom @ultimate decides for now. */
export const decidesFor = ({ handsOff, end }: Goal) =>
	handsOff === null || handsOff.lost || end !== null ? undefined : handsOff;

/** Whom the watchdog of open `goal` runs for: its hands-off person, else who started it; `undefined` once it ended. */
export const watcherOf = (goal: Goal): Someone | undefined =>
	goal.end !== null ? undefined : (decidesFor(goal) ?? goal.by);

/** `text` in a line of a goal: each run of white space one space, and cut to fit. */
export const lineOf = (text: string) => {
	const one = text.replace(/\s+/g, " ").trim();
	return one.length <= LINE_MAX ? one : `${one.slice(0, LINE_MAX - 1)}…`;
};

/** Whether the open `goal` needs somebody to look at it. */
export const needsPerson = ({ end, waiting, handsOff }: Goal) =>
	end === null && (waiting !== "" || (handsOff !== null && (handsOff.lost || !handsOff.reminded)));

/** Hands-off for `who`, whose watchdog is on its way. */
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
		case "met": {
			// How it was checked stands among the decisions, for the report and whoever doubts it.
			const met = criterion(step.n, () => ({ state: "met" }));
			const question = lineOf(`Criterion ${step.n} met? ${goal.criteria[step.n - 1]!.text}`);
			return stepped(met, { kind: "decide", question, picked: "Met", reason: step.how });
		}
		case "failed":
			return criterion(step.n, ({ tries }) => ({
				state: tries + 1 >= TRIES ? "blocked" : "open",
				tries: tries + 1,
			}));
		case "pause": {
			const away = decidesFor(goal);
			if (away !== undefined)
				throw wrong(
					`while hands-off, nothing waits for ${away.name}: decide it yourself with \`decide\` and go on; what only they can do physically (a sign-in, a secret, a command under their own account) goes to a to-do, and the goal goes on. If nothing else is left, \`finish\` with those first in the report`,
				);
			return { ...goal, waiting: step.reason };
		}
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
