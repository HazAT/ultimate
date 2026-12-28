// The store's fires: the job that delivers an automation's text, and what fires one, which delivers or looks.
import { epochNow, int, type JobHandle, obj, type Tx } from "@earendil-works/pi-roam/v1";
import { AutomationId } from "./contract.ts";
import { deliver as deliverFire, firedOf } from "./delivery.ts";
import { automationsPlugin } from "./plugin.ts";
import type { Store } from "./store-context.ts";
import { automationOf } from "./store-rows.ts";
import type { Row } from "./store-tables.ts";

type Fire = { automation: AutomationId; fire: number };

const DeliverJob = automationsPlugin.job("deliver", {
	version: 1,
	args: obj({ automation: AutomationId, fire: int({ min: 1 }) }),
	result: obj({}),
	persist: { resume: "rerun" },
});

export function serveFire(
	{ self, rows, runtime, forget, rehome, pausedBy }: Store,
	{ lookJobs }: { lookJobs: JobHandle<Fire, unknown, undefined> },
) {
	const jobs: JobHandle<Fire, unknown, undefined> = self.job(DeliverJob, {
		run: async ({ automation, fire }, ctx) => {
			await deliverFire(
				{ automation },
				{
					get: (at) =>
						self.tx(async (tx) => {
							const row = await tx.get(rows, { automation });
							// One that was given a script meanwhile sends only news.
							if (row === undefined || row.look !== undefined || fire <= row.calledOff) return undefined;
							return automationOf(row);
						}, at),
					gone: (session, at) => forget(session, at),
					settled: rehome,
					sent: (at) =>
						self.tx(async (tx) => {
							if ((await tx.get(rows, { automation })) !== undefined)
								tx.update(rows, { automation }, { sentAt: epochNow() });
						}, at),
					paused: (problem, at) => pausedBy(automation, problem, at),
				},
				(found) => firedOf(found, fire),
				runtime.value.host,
				ctx,
			);
			return {};
		},
		finish: async (outcome, tx) => {
			const { automation, fire } = outcome.args;
			// Cut off by crashes, which say nothing about the message: it still has to arrive, under its own number.
			if (outcome.kind === "failed") return void tx.start(jobs, { automation, fire }, { key: automation });
			// Fired again meanwhile: those fires are one message.
			const row = await tx.get(rows, { automation });
			if (row !== undefined && row.look === undefined && row.fires > fire)
				tx.start(jobs, { automation, fire: row.fires }, { key: automation });
		},
	});
	/** In `tx`: one more fire of `row`, with `set` in the same commit. One delivery or look at a time per automation. */
	const fire = (tx: Tx, { automation, fires, look }: Row, set: Partial<Row>) => {
		tx.update(rows, { automation }, { ...set, fires: fires + 1 });
		const looks = (Object.hasOwn(set, "look") ? set.look : look) !== undefined;
		tx.start(looks ? lookJobs : jobs, { automation, fire: fires + 1 }, { key: automation });
	};
	return { fire };
}
export type Fires = ReturnType<typeof serveFire>;
