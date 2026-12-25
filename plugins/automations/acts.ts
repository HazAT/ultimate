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
import { type Actor, AUTOMATIONS_MAX, type Automation, type AutomationId, type ScheduleId } from "./contract.ts";
import { listFor, nameOf } from "./lists.ts";
import { mayManage, maySee, mayWatch, mayWrite, type Party } from "./rights.ts";
import { nextOf, type Schedule, ScheduleError } from "./schedule.ts";
import { unnamed } from "./setter.ts";
import { AutomationsStore } from "./store.ts";

type Texts = { readonly name?: string; readonly text?: string; readonly schedule?: Schedule };
type AskedFor = { readonly asker?: PersonId };

const refused = (why: string) => forbidden(`automations: ${why}`);
const wrong = (why: string) => invalid("args", `automations: ${why}`);

/** Why the one that shows a bar isn't sent, timed or deleted. */
const ONLY_A_BAR =
	"this one offers to compact when the context gets full, and has no time of its own: change its `context`, or pause it";

/** The methods of list `list` for `caller`. */
export function actsOf(list: ScheduleId, caller: Caller, host: () => Pick<Host<PiRoamPrincipal>, "root">) {
	const partyFor = ({ asker }: AskedFor): Party => {
		if (caller.kind === "person") return { kind: "person", person: caller.person };
		if (caller.kind === "agent") return { kind: "agent", session: caller.session, asker: asker ?? null };
		throw refused("server code uses the plugin's server contract");
	};
	const actorOf = async (party: Party, root: Ctx<PiRoamPrincipal>): Promise<Actor> => {
		const people = await root.get(People, {});
		const personOf = async (person: PersonId) => ({
			person,
			name: (await people.named({ person }, root))?.name ?? "",
		});
		if (party.kind === "person") return { kind: "person", ...(await personOf(party.person)) };
		const { session, asker } = party;
		const name = await nameOf(session, root);
		return { kind: "agent", session, name, asker: asker === null ? null : await personOf(asker) };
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
			throw refused(`you may not read the answers of session ${schedule.session}`);
	};
	const writer = async (party: Party, session: SessionId, root: Ctx<PiRoamPrincipal>) => {
		if (!(await mayWrite(host(), party, session, root))) throw refused(`you may not write to session ${session}`);
	};
	const mine = async (automation: AutomationId, party: Party, root: Ctx<PiRoamPrincipal>) => {
		const store = await root.get(AutomationsStore, {});
		const found = await store.one({ automation }, root);
		// The same words for one that is gone and one that isn't the caller's to know of.
		if (found === null || !(await mayManage(party, found.automation, root)))
			throw refused(`${automation} is no automation you may change here: its maker and the session's Editors may`);
		return { store, found: found.automation };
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
				for (const row of items) if (await maySee(party, row, root)) seen.push(row);
				return seen.map((row) => ({ ...row, madeBy: unnamed(row.madeBy), setBy: unnamed(row.setBy) }));
			}),
		create: (
			{ call, asker, ...made }: Required<Texts> & AskedFor & { session: SessionId; call: string },
			ctx: Ctx<PiRoamPrincipal>,
		) =>
			asServer(ctx, async (root) => {
				const party = partyFor(asker === undefined ? {} : { asker });
				const store = await root.get(AutomationsStore, {});
				const key = `call:${party.kind === "person" ? party.person : party.session}:${call}`;
				const known = await store.byKey({ key }, root);
				if (known !== null) return known.automation;
				await writer(party, made.session, root);
				await checked(party, made.schedule, root);
				// A session tells how full it is only where its project has a list.
				if (made.schedule.kind === "context") await listFor(made.session, true, root);
				const [by, sessionName] = [await actorOf(party, root), await nameOf(made.session, root)];
				const automation = await store.make({ ...made, list, key, sessionName, by }, root);
				if (automation === null) throw wrong("this list is full: delete some first");
				return automation;
			}),
		update: (
			{ automation, asker, ...texts }: Texts & AskedFor & { automation: AutomationId },
			ctx: Ctx<PiRoamPrincipal>,
		) =>
			asServer(ctx, async (root) => {
				const party = partyFor(asker === undefined ? {} : { asker });
				const { store, found } = await mine(automation, party, root);
				await writer(party, found.session, root);
				const { schedule } = texts;
				if (found.bar && schedule !== undefined && schedule.kind !== "context") throw wrong(ONLY_A_BAR);
				if (schedule !== undefined) await checked(party, schedule, root);
				// From now on it waits on the caller's right.
				else if (found.schedule.kind !== "once") await checked(party, found.schedule, root);
				if (schedule?.kind === "context") await listFor(found.session, true, root);
				return there(await store.update({ automation, ...texts, by: await actorOf(party, root) }, root));
			}),
		pause: ({ automation, ...asked }: { automation: AutomationId } & AskedFor, ctx: Ctx<PiRoamPrincipal>) =>
			asServer(ctx, async (root) => {
				const { store } = await mine(automation, partyFor(asked), root);
				return there(await store.pause({ automation }, root));
			}),
		resume: ({ automation, ...asked }: { automation: AutomationId } & AskedFor, ctx: Ctx<PiRoamPrincipal>) =>
			asServer(ctx, async (root) => {
				const party = partyFor(asked);
				const { store, found } = await mine(automation, party, root);
				await writer(party, found.session, root);
				if (found.state === "done") throw wrong("it is done: give it a new time instead");
				if (found.schedule.kind !== "once") await checked(party, found.schedule, root);
				return there(await store.resume({ automation, by: await actorOf(party, root) }, root));
			}),
		run: ({ automation, ...asked }: { automation: AutomationId } & AskedFor, ctx: Ctx<PiRoamPrincipal>) =>
			asServer(ctx, async (root) => {
				const party = partyFor(asked);
				const { store, found } = await mine(automation, party, root);
				await writer(party, found.session, root);
				if (found.bar) throw wrong(ONLY_A_BAR);
				return there(await store.run({ automation }, root));
			}),
		remove: ({ automation, ...asked }: { automation: AutomationId } & AskedFor, ctx: Ctx<PiRoamPrincipal>) =>
			asServer(ctx, async (root) => {
				const { store, found } = await mine(automation, partyFor(asked), root);
				if (found.bar) throw wrong(ONLY_A_BAR);
				return store.remove({ automation }, root);
			}),
	};
}
