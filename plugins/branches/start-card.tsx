// A branch an agent started, as a row of its own in the transcript, also when a script made the call: its title, how it
// stands now, and the way to its session.
import type { JsonValue, SessionId } from "@earendil-works/pi-roam/v1";
import { useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import type { CardCall, ItemCall, ToolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { EventCard } from "../shared/event-card.tsx";
import { unmarked } from "../shared/first-words.ts";
import { guarded, saying } from "../shared/guard.tsx";
import { Branch as BranchSign } from "../shared/icons.tsx";
import { type Branch, type BranchState, RepositoryKind } from "./contract.ts";
import { Label } from "./label.tsx";
import { messages } from "./messages.ts";
import styles from "./news-card.module.css";
import { BranchLink } from "./news-card.tsx";
import { isAway, OnMachine, useElsewhere } from "./on-machine.tsx";
import { useRepository } from "./use-branch.ts";

/** The text `field` of a call's stored arguments or answer, which may be anything. */
export const textIn = (value: JsonValue | undefined, field: string) => {
	const text = typeof value === "object" && value !== null && !Array.isArray(value) ? value[field] : undefined;
	return typeof text === "string" ? text : undefined;
};
const titleOf = ({ args, subject }: CardCall) => {
	const title = textIn(subject, "title") ?? (args.kind === "object" ? textIn(args.value, "title") : undefined);
	return title && unmarked(title);
};

export const startCard: ToolCard = {
	describe: (call) => {
		const title = titleOf(call);
		return title === undefined
			? { kind: "agent", verb: messages.message("startedOne") }
			: { kind: "agent", verb: messages.message("started", title), object: title };
	},
	standalone: true,
	item: guarded("a started branch's card", Item, saying(messages.message("broken"))),
};

/**
 * A branch with its state as a reader is told it: `waiting` for an owner's yes is the queue's to know, and `stopped`;
 * `waitsFor` another branch, by its title (`undefined` for one the reader may not see).
 */
type Shown = Omit<Branch, "state" | "waitsFor"> & {
	readonly state: BranchState | "waiting" | "stopped" | "waitsFor" | "refused";
	readonly other: string | undefined;
};

const WORDS = {
	starting: "stateStarting",
	working: "stateWorking",
	submitted: "stateSubmitted",
	waiting: "stateWaiting",
	landing: "stateLanding",
	landed: "stateLanded",
	failed: "stateFailed",
	refused: "stateRefused",
	closed: "stateClosed",
	stopped: "stateStopped",
	waitsFor: "stateWaitsForOne",
} as const satisfies Record<Shown["state"], string>;

function Item({ call }: { readonly call: ItemCall }) {
	const { t } = useMessages(messages);
	const branch = useBranch(call.session, textIn(call.subject, "branch") ?? textIn(call.details, "branch"));
	const machine = useElsewhere(call.session).at(branch?.machineId ?? "");
	return (
		<EventCard
			action={branch?.session ? <BranchLink session={branch.session} /> : null}
			data={{ "data-ultimate-started": branch?.state ?? "" }}
			Icon={BranchSign}
			label={
				branch && (
					<>
						<Label {...branch} />
						<span className={styles.state} data-state={branch.state}>
							{branch.state === "waitsFor" && branch.other !== undefined
								? t("stateWaitsFor", branch.other)
								: t(WORDS[branch.state])}
						</span>
						{machine && <OnMachine machine={{ ...machine, away: isAway(branch) }} />}
					</>
				)
			}
			lead={{ text: branch?.state === "starting" ? branch.problem : "" }}
			state={t(branch?.topic ? "startedLabel" : "startedOne")}
			title={branch?.title ?? titleOf(call)}
			tone="link"
		/>
	);
}

const READ = ["branches", "queue"] as const;

/** An owner said no to its landing (`approval.ts`): it didn't break, it waits for its next try. */
const REFUSED = /^.*, an owner, refused it/;

/** Branch `id` as it is now; none where the reader isn't told of it, or it is gone. */
function useBranch(session: SessionId, id: string | undefined): Shown | undefined {
	const { repository } = useRepository(session);
	const hold = useThing(RepositoryKind, session, id === undefined ? undefined : repository, READ);
	if (hold.kind !== "ready") return undefined;
	const { branches, queue } = hold.held.data;
	const found = branches.rows.find(({ branch }) => branch === id);
	const waits = queue.rows.some(({ branch, state }) => branch === id && state === "waiting");
	if (found === undefined) return undefined;
	const { waitsFor } = found;
	const rests = waitsFor !== null && found.state !== "starting";
	return {
		...found,
		state: waits
			? "waiting"
			: found.stopped
				? "stopped"
				: rests
					? "waitsFor"
					: found.state === "failed" && REFUSED.test(found.last?.reason ?? "")
						? "refused"
						: found.state,
		other: branches.rows.find(({ branch }) => branch === waitsFor)?.title,
	};
}
