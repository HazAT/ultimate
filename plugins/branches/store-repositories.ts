// The store's methods on repositories: adding one, its settings, its owners' answers, and retiring and removing it.
import { mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { type Ctx, epochNow, type Implementation, type PiRoamPrincipal, query } from "@earendil-works/pi-roam/v1";
import { NOBODY } from "./approval.ts";
import type { RepositoryId, SettingName } from "./contract.ts";
import { refused } from "./own.ts";
import { ofRepository, openIn } from "./rows.ts";
import type { Cleanup } from "./store-cleanup.ts";
import type { Store } from "./store-context.ts";
import type { Lander } from "./store-landing.ts";
import type { BranchesStore } from "./stored.ts";
import { type BranchRow, Repositories } from "./tables.ts";

type Members = Implementation<typeof BranchesStore, Ctx<PiRoamPrincipal>>;

export function repositoryMethods(
	{ self, repositories, branches, changes, submissions, runtime, ringing }: Store,
	{ dropRetired, end }: Pick<Cleanup, "dropRetired"> & Pick<Lander, "end">,
): Pick<Members, "add" | "configure" | "owned" | "retire" | "remove"> {
	return {
		add: async ({ isolate, ...row }, ctx) => {
			const root = await rootFor(row.repository, runtime.value.home);
			return self.tx(async (tx) => {
				tx.put(repositories, { ...row, isolate: isolate ? 1 : 0, root, removed: 0 });
				return null;
			}, ctx);
		},
		configure: ({ repository, by, from, isolate, ...given }, ctx) =>
			ringing(
				self.tx(async (tx) => {
					const old = await tx.get(repositories, { repository });
					if (old === undefined) return null;
					for (const list of ["checks", "setup"] as const)
						if (from && given[list] && JSON.stringify(from[list]) !== JSON.stringify(old[list]))
							throw refused("somebody else changed these settings in the same moment: try again");
					const switched = isolate === undefined ? {} : { isolate: isolate ? 1 : 0 };
					const set = { ...given, ...switched };
					tx.update(repositories, { repository }, set);
					for (const setting of Object.keys(set) as SettingName[])
						if (JSON.stringify(set[setting]) !== JSON.stringify(old[setting]))
							tx.put(changes, { repository, setting, by, at: epochNow() });
					return null;
				}, ctx),
			),
		owned: ({ owners }, ctx) =>
			self.tx(async (tx) => {
				const all: RepositoryId[] = [];
				for await (const { repository } of tx.rows(repositories, query(Repositories))) all.push(repository);
				for (const repository of all)
					for await (const { submission, approval } of tx.rows(submissions, openIn(repository)))
						if (approval !== undefined && approval.by !== NOBODY && !owners.includes(approval.by))
							tx.update(submissions, { submission }, { approval: { ...approval, by: NOBODY } });
				return null;
			}, ctx),
		retire: ({ repository }, ctx) =>
			ringing(
				self.tx(async (tx) => {
					const settings = await tx.get(repositories, { repository });
					if (settings === undefined) return null;
					if (settings.removed === 0) tx.update(repositories, { repository }, { removed: 1 });
					const rows: BranchRow[] = [];
					for await (const row of tx.rows(branches, ofRepository(repository))) rows.push(row);
					for (const row of rows) await end(tx, row, true);
					return null;
				}, ctx),
			),
		remove: ({ repository }, ctx) =>
			self.tx(async (tx) => {
				tx.update(repositories, { repository }, { removed: 2 });
				await dropRetired(tx, repository);
				return null;
			}, ctx),
	};
}

/** The plugin's folder for `repository`, outside the Pi's own folders, which are hidden from sessions' files. */
async function rootFor(repository: RepositoryId, home: string): Promise<string> {
	const root = join(home, ".local", "share", "ultimate-branches", repository);
	await mkdir(root, { recursive: true, mode: 0o700 });
	return realpath(root);
}
