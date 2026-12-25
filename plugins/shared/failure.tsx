// Why something failed: the provider's words as a sentence, and under them, one press away, all that it sent.
import { useId, useState } from "react";
import { EventCode } from "./event-card.tsx";
import styles from "./failure.module.css";
import { failureStart } from "./failure.ts";
import { Chevron } from "./icons.tsx";
import { inPlace } from "./in-place.ts";

/** `raw`: the failure as it came; more than one where several tries failed alike. `note`: what else to say, quietly. */
export function Failure({ raw, note = "" }: { readonly raw: readonly string[]; readonly note?: string }) {
	const [open, setOpen] = useState(false);
	const all = useId();
	const start = failureStart(raw[0] ?? "");
	const words = (
		<span className={styles.words}>
			{start}
			{note === "" ? null : <span className={styles.note}> · {note}</span>}
		</span>
	);
	if (raw.length === 1 && raw[0] === start) return <div className={styles.line}>{words}</div>;
	return (
		<>
			<button
				aria-controls={open ? all : undefined}
				aria-expanded={open}
				className={`${styles.line} ${styles.fold}`}
				onClick={(event) => inPlace(event, () => setOpen(!open))}
				type="button"
			>
				{words}
				<Chevron />
			</button>
			{open ? (
				<div className={styles.all} id={all}>
					<EventCode>{raw.join("\n\n")}</EventCode>
				</div>
			) : null}
		</>
	);
}
