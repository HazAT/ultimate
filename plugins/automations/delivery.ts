// One fire's way to its session. It is sent under a stable id until the session has it, so it arrives once.
import type { Ctx, Host, PersonId, PiRoamPrincipal, SessionId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { send, untilDone } from "../shared/deliver.ts";
import { type Automation, type AutomationId, type By, Fired, type Problem, type ScheduleId } from "./contract.ts";
import { listFor } from "./lists.ts";
import { automationsPlugin } from "./plugin.ts";
import { stillMay } from "./rights.ts";
import { wordsOf } from "./schedule.ts";
import { setterOf } from "./setter.ts";

type Records = {
	/** The automation as it is now; `undefined` once deleted or this fire was called off. */
	readonly get: (ctx: Ctx<PiRoamPrincipal>) => Promise<Automation | undefined>;
	/** Its session was deleted. */
	readonly gone: (session: SessionId, ctx: Ctx<PiRoamPrincipal>) => Promise<void>;
	/** Its session's list is `list` now. */
	readonly settled: (session: SessionId, list: ScheduleId, ctx: Ctx<PiRoamPrincipal>) => Promise<void>;
	readonly sent: (ctx: Ctx<PiRoamPrincipal>) => Promise<void>;
	readonly paused: (problem: Problem, ctx: Ctx<PiRoamPrincipal>) => Promise<void>;
};

/** Every try looks again: the automation, its session and the right may have changed since the last one. */
export function deliver(
	{ automation, fire }: { automation: AutomationId; fire: number },
	records: Records,
	host: Pick<Host<PiRoamPrincipal>, "root">,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const attempt = async () => {
		const found = await records.get(ctx);
		if (found === undefined) return;
		const { session, schedule, setBy } = found;
		const [place] = await (await ctx.get(Things, {})).archivedOf({ workspaces: [session] }, ctx);
		if (place === undefined) return records.gone(session, ctx);
		if (place.archived) return records.paused("archived", ctx);
		const watched = schedule.kind === "answer" ? schedule.session : null;
		if (!(await stillMay(host, setBy, session, watched, ctx))) return records.paused("right", ctx);
		const data = { automation, name: found.name, text: found.text, person: personOf(setBy) };
		const report = {
			session,
			id: `${automation}:${fire}`,
			text: firedText(found),
			entry: { kind: Fired.kind, data },
		};
		// What this try holds goes with it: a session that wasn't reachable is looked up anew.
		await host.root(async (root) => {
			// Moved to another project since: its automations go along.
			await records.settled(session, (await listFor(session, true, root))!, ctx);
			await send(report, { plugin: automationsPlugin.name, name: "Automations" }, root);
		}, ctx);
		return records.sent(ctx);
	};
	return untilDone(`automations: sending ${automation}`, () => attempt().then(() => true), ctx);
}

/** What the agent reads (English: prompts are never translated). */
function firedText({ automation, name, text, schedule, setBy }: Automation): string {
	return `The automation "${name}" (${automation}, ${wordsOf(schedule)}, set by ${setterOf(setBy)}) sent this:\n\n${text}`;
}

/** The person an automation of `by` runs for. */
function personOf(by: By): PersonId | null {
	const actor = by.kind === "plugin" ? by.for : by;
	return (actor?.kind === "person" ? actor.person : actor?.asker?.person) ?? null;
}
