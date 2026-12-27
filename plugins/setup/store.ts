// What the setup did, or found done, so that it does nothing twice and undoes no choice somebody made since.
import {
	arr,
	bool,
	EpochMs,
	epochNow,
	type FacetHost,
	json,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { Chosen } from "./contract.ts";
import { setupPlugin } from "./plugin.ts";

const Row = {
	/** One of `STEPS`, a project's id, or a folder that is being made (`folder.ts`). */
	step: str(),
	at: EpochMs,
	/** Of `model` and `small`: what the setup chose; `null`: it left that to somebody, or found no small one. */
	chosen: json(union([Chosen, nul()]), { version: 1 }),
	/** Of a project: the owner who asked for it on their page as they made it; empty: nobody, it stays as it is. */
	maker: str(),
	/** Of a project: its folder on This device as it appeared, since others may change it later; empty: elsewhere. */
	folder: str(),
	/** Of a project: whether it is set up, and the repository made there (empty: none). */
	done: bool(),
	repository: str(),
};
const Step = obj({ ...Row, chosen: union([Chosen, nul()]) });
type Step = Static<typeof Step>;

export const STEPS = {
	/** It looked at this Pi for the first time. */
	first: "first",
	/** Somebody had made Ultimate here themselves: it, the model and the start app are theirs. */
	byHand: "by hand",
	home: "home",
	model: "model",
	/** The small model of Ultimate's functions. */
	small: "small",
	/** The owner took Ultimate off this Pi: nothing is done until they set it up again. */
	undone: "undone",
} as const;

export const Steps = setupPlugin.table("steps", { version: 1, columns: Row, key: ["step"] });

export const SetupStore = setupPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		steps: queries(Step, { all: obj({}) }),
		all: method(obj({}), arr(Step)),
		mark: method(obj({ steps: arr(str()) })),
		chose: method(obj({ step: str(), chosen: union([Chosen, nul()]) })),
		/** A project appeared. */
		appeared: method(obj({ project: str(), folder: str() })),
		/** Owner `maker` asks for `project` to be set up, in `folder` where it had not appeared yet. */
		asked: method(obj({ project: str(), maker: str(), folder: str() })),
		/** Owner `maker` told Ultimate to have `project` in `folder` set up, or finished: from the start, whatever was before. */
		told: method(obj({ project: str(), maker: str(), folder: str() })),
		setUp: method(obj({ project: str(), repository: str() })),
		forget: method(obj({ step: str() })),
	},
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SetupStore, (_params, self) => {
		const table = self.table(Steps);
		const NOTHING = { chosen: null, maker: "", folder: "", done: false, repository: "" };
		const row = (step: string): Step => ({ ...NOTHING, step, at: epochNow() });
		return {
			steps: self.queries(
				table,
				{ map: (each) => each, reads: ["step", "at", "chosen", "maker", "folder", "done", "repository"] },
				{ all: (_args: Record<never, never>) => query(Steps) },
			),
			all: (_args, ctx) =>
				self.tx(async (tx) => {
					const found: Step[] = [];
					for await (const each of tx.rows(table, query(Steps))) found.push(each);
					return found;
				}, ctx),
			mark: ({ steps }, ctx) =>
				self.tx(async (tx) => {
					for (const step of steps) if ((await tx.get(table, { step })) === undefined) tx.put(table, row(step));
					return null;
				}, ctx),
			chose: ({ step, chosen }, ctx) =>
				self.tx(async (tx) => {
					tx.put(table, { ...row(step), chosen });
					return null;
				}, ctx),
			appeared: ({ project, folder }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(table, { step: project })) === undefined) tx.put(table, { ...row(project), folder });
					return null;
				}, ctx),
			asked: ({ project, maker, folder }, ctx) =>
				self.tx(async (tx) => {
					const found = await tx.get(table, { step: project });
					if (found === undefined) tx.put(table, { ...row(project), folder, maker });
					else if (found.maker === "") tx.update(table, { step: project }, { maker });
					return null;
				}, ctx),
			told: ({ project, maker, folder }, ctx) =>
				self.tx(async (tx) => {
					tx.put(table, { ...row(project), folder, maker });
					return null;
				}, ctx),
			setUp: ({ project, repository }, ctx) =>
				self.tx(async (tx) => {
					tx.update(table, { step: project }, { done: true, repository });
					return null;
				}, ctx),
			forget: ({ step }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(table, { step });
					return null;
				}, ctx),
		};
	});
}
