// The store's colours and labels of branches, and the sweep at start that gives them to branches older than they are.
import type { Tx } from "@earendil-works/pi-roam/v1";
import type { BranchHue, BranchId } from "./contract.ts";
import { hueFor, labelFor } from "./labels.ts";
import { huesIn, inState, ofRepository } from "./rows.ts";
import type { Store } from "./store-context.ts";
import type { BranchRow } from "./tables.ts";

export function serveHues({ self, branches, hues }: Store) {
	/** In `tx`: gives branch `row`, which has none yet, a colour; answers its label: `asked`, unless another open one has that. */
	const labelled = async (tx: Tx, row: Pick<BranchRow, "branch" | "repository" | "title">, asked: string) => {
		const open = new Map<BranchId, string>();
		for await (const { branch, topic, state } of tx.rows(branches, ofRepository(row.repository)))
			if (branch !== row.branch && state !== "landed" && state !== "closed") open.set(branch, topic);
		const taken: { readonly hue: BranchHue; readonly label: string }[] = [];
		let last: { readonly hue: BranchHue; readonly given: number } | undefined;
		for await (const each of tx.rows(hues, huesIn(row.repository))) {
			const label = open.get(each.branch);
			if (label !== undefined) taken.push({ hue: each.hue, label });
			last = each;
		}
		const { branch, repository, title } = row;
		const hue = hueFor(
			taken.map((each) => each.hue),
			last?.hue,
		);
		tx.put(hues, { branch, repository, hue, given: (last?.given ?? 0) + 1 });
		return labelFor(
			asked,
			title,
			taken.map(({ label }) => label),
		);
	};

	// Those open since before branches had labels of their own and colours, the oldest first.
	self.onLive(async (ctx) => {
		const found = await self.tx(async (tx) => {
			const without: BranchRow[] = [];
			// By state: what finished, most of them, isn't read.
			for (const state of ["starting", "working", "submitted", "landing", "failed"] as const)
				for await (const row of tx.rows(branches, inState(state)))
					if (!(await tx.get(hues, { branch: row.branch }))) without.push(row);
			return without.sort((a, b) => a.startedAt - b.startedAt);
		}, ctx);
		// One at a time: a transaction's queries don't find what it wrote.
		for (const { branch } of found)
			await self.tx(async (tx) => {
				const row = await tx.get(branches, { branch });
				if (row !== undefined) tx.update(branches, { branch }, { topic: await labelled(tx, row, row.topic) });
			}, ctx);
	});

	return { labelled };
}
export type Hues = ReturnType<typeof serveHues>;
