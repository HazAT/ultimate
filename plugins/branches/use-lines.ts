// The lines each landing brought, by the commit it landed as; none until the server said, and for one it can't tell of.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import type { Logged, RepositoryId } from "./contract.ts";
import { LandedLines } from "./lines.ts";

export type Changed = { readonly added: number; readonly removed: number };

const NOTHING = [] as const;
const NONE: ReadonlyMap<string, Changed> = new Map();

export function useLines(
	workspace: WorkspaceId,
	repository: RepositoryId,
	landings: readonly Pick<Logged, "landed">[],
): ReadonlyMap<string, Changed> {
	const hold = useHeld(LandedLines, {}, NOTHING);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const [lines, setLines] = useState(NONE);
	const landed = landings.map((landing) => landing.landed).join();
	// biome-ignore lint/correctness/useExhaustiveDependencies: another landing asks again.
	useEffect(() => {
		if (held === undefined) return;
		let shown = true;
		void overlap((ctx) => held.plain.of({ workspace, repository }, ctx)).then((reply) => {
			if (shown && reply.kind === "done") setLines(new Map(reply.value.map((each) => [each.landed, each])));
		});
		return () => {
			shown = false;
		};
	}, [held, workspace, repository, landed, overlap]);
	return lines;
}
