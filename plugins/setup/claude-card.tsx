// The offer of Claude Code on a Pi without a model: one press where its command is logged in, else what is missing.
import { Button } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	useAction,
	useHeld,
	useMessages,
	usePageSlot,
	useWatch,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect } from "react";
import { ClaudeMachine, ClaudeModels } from "../claude-code/contract.ts";
import styles from "./home.module.css";
import { messages } from "./messages.ts";
import { ClaudeDeclined } from "./web-plugin.ts";

const READ = ["cli"] as const;
const NOTHING = [] as const;
const NONE = {};

/** `onOffer` hears whether the card shows. */
export function ClaudeCard({ pi, onOffer }: { readonly pi: WorkspaceId; readonly onOffer: (shows: boolean) => void }) {
	const { t } = useMessages(messages);
	const [declined, setDeclined] = usePageSlot(ClaudeDeclined);
	// Without Claude Code's plugin, or with one that doesn't tell this yet, it is never ready: no card.
	const hold = useHeld(ClaudeMachine, declined ? undefined : NONE, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const checking = useAction(held);
	const place = useWorkspace(pi, NOTHING);
	const make = place.kind === "ready" ? place.held.can.make : undefined;
	const making = useAction(make);
	// It has a value only while somebody follows it.
	const models = useWatch(held?.plain.models);
	const state = held?.data.cli.state;
	const isKnown = state !== undefined && state !== "checking" && (state !== "ready" || models !== undefined);
	const shows = !declined && isKnown && state !== "missing";
	useLayoutEffect(() => onOffer(shows), [onOffer, shows]);
	if (!shows || held === undefined) return null;
	const { cli } = held.data;
	const usable = state === "ready" && (models ?? 0) > 0;
	const title = usable ? "claudeTitle" : state === "loggedOut" ? "claudeOutTitle" : "claudeSilentTitle";
	return (
		<section aria-labelledby="ultimate-claude" className={styles.card} data-claude-card={usable ? "usable" : state}>
			<h2 id="ultimate-claude">{t(title)}</h2>
			<p>
				{usable
					? t("claudePlan", cli.plan)
					: state === "loggedOut"
						? t("claudeOut")
						: state === "ready"
							? t("claudeNoModels")
							: state === "conflict"
								? t("claudeConflict", cli.variables.join(", "))
								: t("claudeUnknown")}
			</p>
			{state === "loggedOut" ? <code>claude auth login</code> : null}
			<div className={styles.acts}>
				{usable ? (
					<Button
						disabled={make === undefined || making.pending}
						hierarchy="primary"
						onClick={() =>
							void making.run((ctx) =>
								make!.makeThing({ kind: ClaudeModels.name, name: "Claude Code", input: {} }, ctx),
							)
						}
					>
						{t("claudeUse")}
					</Button>
				) : (
					<Button
						disabled={checking.pending}
						hierarchy="secondary"
						onClick={() => void checking.run((ctx) => held.plain.check({}, ctx))}
					>
						{t("checkAgain")}
					</Button>
				)}
				<Button hierarchy="tertiary" onClick={() => setDeclined(true)}>
					{t("notNow")}
				</Button>
			</div>
			<ErrorLine text={making.error ?? checking.error} />
		</section>
	);
}
