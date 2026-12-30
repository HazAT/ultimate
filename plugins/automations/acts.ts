// The list's methods for its callers: who may do it, then the store does it. Every check reads the roles at the call.
import {
	type Caller,
	type Ctx,
	forbidden,
	type Host,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { People } from "@earendil-works/pi-roam/v1/server";
import {
	type Actor,
	AUTOMATIONS_MAX,
	type Automation,
	type AutomationId,
	type By,
	isOwnLook,
	type Last,
	type LookInput,
	type Run,
	type ScheduleId,
} from "./contract.ts";
import { listFor, nameOf } from "./lists.ts";
import { mayLook, mayManage, mayRead, maySee, mayWatch, mayWrite, type Party, personOf } from "./rights.ts";
import { nextOf, type Schedule, ScheduleError } from "./schedule.ts";
import { unnamed } from "./setter.ts";
import { AutomationsStore } from "./store.ts";

type Texts = { readonly name?: string; readonly text?: string; readonly schedule?: Schedule };
type AskedFor = { readonly asker?: PersonId; readonly also?: readonly PersonId[] };

const refused = (why: string) => forbidden(`automations: ${why}`);
const wrong = (why: string) => invalid("args", `automations: ${why}`);

/** `automation` without what its last run says. */
export const unread = (automation: Automation): Automation =>
	automation.look === null ? automation : { ...automation, look: { ...automation.look, last: null, lastNews: null } };

/** `automation` for an agent, whose news goes to a person: what others wrote is theirs to hand over. */
function unworded(automation: Automation): Automation {
	const { last, lastNews, ...look } = automation.look!;
	// A plugin's own look's run that found no news told nobody: its line is for whoever may see the automation, as in `runs`.
	const said = (one: Last) => isOwnLook(automation) && (one.outcome === "update" || one.outcome === "nothing");
	const quiet = (one: Last | null) => one && (said(one) ? one : { ...one, line: "" });
	return { ...automation, look: { ...look, last: quiet(last), lastNews: quiet(lastNews) } };
}

/** The same for a run; why a look failed stays, as an agent is asked to repair it. */
function unwordedRun(run: Run): Run {
	if (run.outcome === "nothing" || run.outcome === "failed" || run.sentAt !== null) return run;
	// News that doesn't count makes no card: if there is one, it only says that the automation has ended.
	const inbox = run.inbox && (run.outcome === "relevant" || run.outcome === "passed");
	const line = inbox ? NOT_HANDED : NOT_TOLD;
	return { ...run, inbox, line, news: [], more: run.news.length + run.more, over: "" };
}
const NOT_HANDED =
	"Its news went to a person and is not given to you: they hand it over from their Inbox if they want to.";
const NOT_TOLD = "Nobody was given its news, nor are you.";

function jsonIn(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		throw wrong("`seen` has to be what the script printed as seen, as JSON");
	}
}

/** Why the one that shows a bar isn't sent, timed or deleted. */
const ONLY_A_BAR =
	"this one offers to compact when the context gets full, and has no time of its own: change its `context`, or pause it";

/** Why a script wasn't taken. */
const NO_SCRIPT =
	"a script runs by itself on This device, so only an agent that runs commands there sets, changes or resumes one, and only in a run that a person asked for. Tell the people here so; one of them can ask for it in a message";
/** The same, where the run has nobody's word: the agent's means differ from those of `NO_DEVICE`. */
const UNASKED =
	"a script runs by itself on This device, so it is set, changed or resumed only in a run that a person asked for: one that their own message, their answer to your card or an automation that runs for them began, up to your final answer. In this one nobody's word counts: a report, a note or another agent's message came since, or your final answer did. Nothing was changed. Ask the person to say it in a message of their own, and do it in the run that message starts";
const NO_DEVICE =
	"a script runs by itself on This device, and this session's agent may not run commands there, so it can't set, change or resume one. Nothing was changed. Tell the people here so: one who may give this session's agent This device can, or another session whose agent works there sets it";
/** What else to say to an agent that is refused, where it may be for want of somebody else's right than its asker's. */
const otherwise = (party: Party) =>
	party.kind === "agent" && party.also.length > (party.asker === null ? 1 : 0)
		? ". This run goes by the words of more than one person, so it does only what each of them may; one who may do this can ask for it in a message of their own"
		: "";
/** The kinds of time a script can be looked at. */
const CLOCKS = ["once", "every", "cron"];

/** The methods of list `list` for `caller`. */
export function actsOf(list: ScheduleId, caller: Caller, host: () => Pick<Host<PiRoamPrincipal>, "root">) {
	const partyFor = ({ asker, also = [] }: AskedFor): Party => {
		if (caller.kind === "person") return { kind: "person", person: caller.person };
		if (caller.kind === "agent") return { kind: "agent", session: caller.session, asker: asker ?? null, also };
		throw refused("server code uses the plugin's server contract");
	};
	const actorOf = async (party: Party, root: Ctx<PiRoamPrincipal>): Promise<Actor> => {
		const people = await root.get(People, {});
		const personOf = async (person: PersonId) => ({
			person,
			name: (await people.named({ person }, root))?.name ?? "",
		});
		if (party.kind === "person") return { kind: "person", ...(await personOf(party.person)) };
		const { session } = party;
		const name = await nameOf(session, root);
		const asker = party.asker === null ? null : await personOf(party.asker);
		const also = await Promise.all(party.also.map(personOf));
		return { kind: "agent", session, name, asker, ...(also.length === 0 ? {} : { also }) };
	};
	/** Refuses a schedule that can't be, and one waiting for a session `party` may not read. */
	const checked = async (party: Party, schedule: Schedule, root: Ctx<PiRoamPrincipal>) => {
		try {
			const next = nextOf(schedule, Date.now());
			if (schedule.kind === "once" && next! <= Date.now())
				throw wrong(`${new Date(schedule.at).toISOString()} is past; it is ${new Date().toISOString()}`);
		} catch (error) {
			throw error instanceof ScheduleError ? wrong(error.message) : error;
		}
		if (schedule.kind === "answer" && !(await mayWatch(host(), party, schedule.session, root)))
			throw refused(
				`you may not read the answers of session ${schedule.session}. Nothing was changed: tell the people here what you wanted to watch`,
			);
	};
	const writer = async (party: Party, session: SessionId, root: Ctx<PiRoamPrincipal>) => {
		if (!(await mayWrite(host(), party, session, root)))
			throw refused(
				`you may not write to session ${session}${otherwise(party)}. Nothing was changed: tell the people here what you wanted it to send`,
			);
	};
	/** Refuses a script of `by` for `session`, which they may not have run. */
	const looker = async (by: By, session: SessionId, root: Ctx<PiRoamPrincipal>) => {
		if (by.kind === "agent" && by.asker === null) throw refused(UNASKED);
		if (!(await mayLook(by, session, root))) throw refused(NO_DEVICE);
	};
	const timed = (schedule: Schedule) => {
		if (!CLOCKS.includes(schedule.kind))
			throw wrong(
				"a script looks at a time, at an interval or by a cron line, not when a session answers or fills up",
			);
	};
	const mine = async (automation: AutomationId, party: Party, root: Ctx<PiRoamPrincipal>) => {
		const store = await root.get(AutomationsStore, {});
		const found = await store.one({ automation }, root);
		// The same words for one that is gone and one that isn't the caller's to know of.
		if (found === null || found.list !== list || !(await mayManage(party, found.automation, root)))
			throw refused(
				`${automation} is no automation you may change here: its maker and the session's Editors may${otherwise(party)}`,
			);
		return { store, found: found.automation };
	};
	/** The store, for somebody who may see `automation`. */
	const seen = async (automation: AutomationId, party: Party, root: Ctx<PiRoamPrincipal>) => {
		const store = await root.get(AutomationsStore, {});
		const found = await store.one({ automation }, root);
		if (found === null || found.list !== list || !(await mayRead(party, found.automation, root)))
			throw refused(`${automation} is no automation you may see here: \`list\` names those you may`);
		return store;
	};
	/** `automation` without what it found, for somebody who may stop it and no longer read its session. */
	const readable = async (automation: Automation, party: Party, root: Ctx<PiRoamPrincipal>): Promise<Automation> => {
		if (automation.look === null) return automation;
		if (!(await mayRead(party, automation, root))) return unread(automation);
		return party.kind === "agent" && automation.look.to === "inbox" ? unworded(automation) : automation;
	};
	const there = (automation: Automation | null): Automation => {
		if (automation === null) throw wrong("this automation was deleted meanwhile");
		return automation;
	};
	const asServer = <T>(ctx: Ctx<PiRoamPrincipal>, fn: (root: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		host().root(fn, ctx);

	return {
		list: (asked: AskedFor, ctx: Ctx<PiRoamPrincipal>) =>
			asServer(ctx, async (root) => {
				const party = partyFor(asked);
				const store = await root.get(AutomationsStore, {});
				const seen: Automation[] = [];
				const { items } = await store.automations.ofList.page({ list }, AUTOMATIONS_MAX, root);
				for (const row of items) if (await maySee(party, row, root)) seen.push(await readable(row, party, root));
				return seen.map((row) => ({ ...row, madeBy: unnamed(row.madeBy), setBy: unnamed(row.setBy) }));
			}),
		create: (
			{
				call,
				asker,
				also,
				look,
				...made
			}: Required<Texts> & AskedFor & { session: SessionId; call: string; look?: LookInput },
			ctx: Ctx<PiRoamPrincipal>,
		) =>
			asServer(ctx, async (root) => {
				const party = partyFor({ ...(asker && { asker }), ...(also && { also }) });
				const store = await root.get(AutomationsStore, {});
				const key = `call:${party.kind === "person" ? party.person : party.session}:${call}`;
				const known = await store.byKey({ key }, root);
				if (known !== null) return readable(known.automation, party, root);
				await writer(party, made.session, root);
				await checked(party, made.schedule, root);
				// A session tells how full it is only where its project has a list.
				if (made.schedule.kind === "context") await listFor(made.session, true, root);
				const [by, sessionName] = [await actorOf(party, root), await nameOf(made.session, root)];
				if (look !== undefined) {
					timed(made.schedule);
					// People have an agent make one: nobody types a script on the page.
					if (party.kind !== "agent") throw refused(NO_SCRIPT);
					await looker(by, made.session, root);
				}
				const looks = look === undefined ? {} : { look };
				const automation = await store.make({ ...made, ...looks, list, key, sessionName, by }, root);
				if (automation === null) throw wrong("this list is full: delete some first");
				return readable(automation, party, root);
			}),
		update: (
			{
				automation,
				asker,
				also,
				look,
				startOver,
				...texts
			}: Texts & AskedFor & { automation: AutomationId; look?: LookInput | null; startOver?: boolean },
			ctx: Ctx<PiRoamPrincipal>,
		) =>
			asServer(ctx, async (root) => {
				const party = partyFor({ ...(asker && { asker }), ...(also && { also }) });
				const { store, found } = await mine(automation, party, root);
				await writer(party, found.session, root);
				const { schedule } = texts;
				if (found.bar && schedule !== undefined && schedule.kind !== "context") throw wrong(ONLY_A_BAR);
				if (schedule !== undefined) await checked(party, schedule, root);
				// From now on it waits on the caller's right.
				else if (found.schedule.kind !== "once") await checked(party, found.schedule, root);
				if (schedule?.kind === "context") await listFor(found.session, true, root);
				const by = await actorOf(party, root);
				if ((look !== undefined || startOver === true) && found.madeBy.kind === "plugin")
					throw wrong(`it belongs to ${found.madeBy.name}, whose own code says what it does`);
				if (look !== undefined || (found.look !== null && !isOwnLook(found))) {
					if (look !== null) timed(schedule ?? found.schedule);
					if (look !== undefined && party.kind !== "agent") throw refused(NO_SCRIPT);
					// From now on it runs for the caller, whatever they change.
					await looker(by, found.session, root);
				}
				if (look !== undefined && found.bar) throw wrong(ONLY_A_BAR);
				const looks = {
					...(look === undefined ? {} : { look }),
					...(startOver === undefined ? {} : { startOver }),
				};
				return readable(there(await store.update({ automation, ...texts, ...looks, by }, root)), party, root);
			}),
		pause: ({ automation, ...asked }: { automation: AutomationId } & AskedFor, ctx: Ctx<PiRoamPrincipal>) =>
			asServer(ctx, async (root) => {
				const party = partyFor(asked);
				const { store } = await mine(automation, party, root);
				const paused = await readable(there(await store.pause({ automation }, root)), party, root);
				// Theirs to stop, though somebody may have set it since from a session they have no role in.
				return { ...paused, madeBy: unnamed(paused.madeBy), setBy: unnamed(paused.setBy) };
			}),
		resume: ({ automation, ...asked }: { automation: AutomationId } & AskedFor, ctx: Ctx<PiRoamPrincipal>) =>
			asServer(ctx, async (root) => {
				const party = partyFor(asked);
				const { store, found } = await mine(automation, party, root);
				await writer(party, found.session, root);
				if (found.state === "done") throw wrong("it is done: give it a new time instead");
				if (found.schedule.kind !== "once") await checked(party, found.schedule, root);
				const by = await actorOf(party, root);
				if (found.look !== null && !isOwnLook(found)) await looker(by, found.session, root);
				return readable(there(await store.resume({ automation, by }, root)), party, root);
			}),
		run: ({ automation, ...asked }: { automation: AutomationId } & AskedFor, ctx: Ctx<PiRoamPrincipal>) =>
			asServer(ctx, async (root) => {
				const party = partyFor(asked);
				const { store, found } = await mine(automation, party, root);
				await writer(party, found.session, root);
				if (found.bar) throw wrong(ONLY_A_BAR);
				// Its message would count as from that person, who asked for nothing now.
				if (party.kind === "agent" && party.asker === null && found.look === null && personOf(found.setBy) !== null)
					throw refused(
						"it sends in a person's name, and nobody asked for this run, so it waits for its own time",
					);
				return readable(there(await store.run({ automation }, root)), party, root);
			}),
		remove: ({ automation, ...asked }: { automation: AutomationId } & AskedFor, ctx: Ctx<PiRoamPrincipal>) =>
			asServer(ctx, async (root) => {
				const { store, found } = await mine(automation, partyFor(asked), root);
				if (found.bar) throw wrong(ONLY_A_BAR);
				return store.remove({ automation }, root);
			}),
		runs: (
			{ automation, before, ...asked }: { automation: AutomationId; before?: number } & AskedFor,
			ctx: Ctx<PiRoamPrincipal>,
		) =>
			asServer(ctx, async (root) => {
				const party = partyFor(asked);
				const store = await seen(automation, party, root);
				const found = await store.runs({ automation, ...(before === undefined ? {} : { before }) }, root);
				if (party.kind === "person") return found;
				const one = (await store.one({ automation }, root))?.automation;
				// One whose script was taken away says no more for whom its news was.
				const toAgent = one?.look?.to === "agent";
				// A plugin's own look that only says how it went tells nobody: its line is for whoever may see the automation.
				const said = (run: Run) => one !== undefined && isOwnLook(one) && run.news.length + run.more === 0;
				return {
					...found,
					runs: found.runs.map((run) => ((toAgent && !run.inbox) || said(run) ? run : unwordedRun(run))),
				};
			}),
		script: ({ automation, ...asked }: { automation: AutomationId } & AskedFor, ctx: Ctx<PiRoamPrincipal>) =>
			asServer(ctx, async (root) => (await seen(automation, partyFor(asked), root)).script({ automation }, root)),
		attempt: (
			{
				session,
				look,
				seen: given = "",
				...asked
			}: { session: SessionId; look: LookInput; seen?: string } & AskedFor,
			ctx: Ctx<PiRoamPrincipal>,
		) =>
			asServer(ctx, async (root) => {
				const party = partyFor(asked);
				if (party.kind !== "agent") throw refused(NO_SCRIPT);
				await writer(party, session, root);
				const by = await actorOf(party, root);
				await looker(by, session, root);
				const known = given === "" ? "" : JSON.stringify(jsonIn(given));
				const tried = await (await root.get(AutomationsStore, {})).attempt(
					{ session, look, seen: known, by },
					root,
				);
				if (tried === null) throw refused(NO_SCRIPT);
				return tried;
			}),
	};
}
