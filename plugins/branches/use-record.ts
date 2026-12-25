// A landing in full, read once when a part of the page shows it.
import { type Hold, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import type { LandingRecord, RepositoryKind, SubmissionId } from "./contract.ts";

/** The repository as a part of the page holds it, whatever it reads of it. */
export type HeldRepository = Extract<Hold<typeof RepositoryKind.contract, readonly []>, { kind: "ready" }>["held"];

export function useRecord(held: HeldRepository, submission: SubmissionId) {
	const { overlap } = useAction(held);
	const [record, setRecord] = useState<LandingRecord>();
	const [failed, setFailed] = useState(false);
	const read = held.can.read;
	useEffect(() => {
		if (read === undefined) return;
		let shown = true;
		void overlap((ctx) => read.record({ submission }, ctx)).then((reply) => {
			if (!shown) return;
			setFailed(reply.kind !== "done");
			if (reply.kind === "done") setRecord(reply.value);
		});
		return () => {
			shown = false;
		};
	}, [read, submission, overlap]);
	return { record, failed };
}
