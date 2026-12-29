// The key over a coordinator's chat that opens and closes its changes beside it, with how many lines they are. It is there only
// while there are some that this reader may see.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { CallSplitIcon, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { ChangesPaneToken } from "@earendil-works/pi-roam/v1/web/vcs";
import { useLayoutEffect, useState } from "react";
import { guarded } from "../shared/guard.tsx";
import styles from "./changes.module.css";
import { Lines } from "./lines-changed.tsx";
import { messages } from "./messages.ts";
import { useBranchOf } from "./use-branch.ts";
import { sumOf, useChanges } from "./use-changes.ts";

const { part } = ChangesPaneToken;
const PANE = `side:${part}` as PaneId;

type Props = {
	readonly session: SessionId;
	/** `chat`: at the top right over it (`ultimate.transcript`'s `ChatCorner` places it), on a desktop; `box`: above the message box, on a phone. */
	readonly at: "chat" | "box";
};

export const ChangesKey = guarded("the key to a coordinator's changes", ({ session, at }: Props) => {
	const narrow = useNarrowViewport();
	const branch = useBranchOf(session, session);
	const main = useMainConversation(session);
	if (narrow !== (at === "box") || branch === undefined || branch === "loading" || main.kind !== "ready") return null;
	// Without isolation it has no changes of its own; finished and cleaned up, no folder.
	const has = branch.gitBranch !== "" && ["none", "kept"].includes(branch.cleanup.state);
	return has && main.main ? <Key at={at} conversation={main.main} session={session} /> : null;
});

function Key({ session, conversation, at }: Props & { readonly conversation: ConversationKey }) {
	const { t } = useMessages(messages);
	const tabs = useSessionTabs();
	const { changes } = useChanges(session, conversation);
	const isOpen = tabs?.views.some(({ pane }) => pane === PANE) === true;
	const [inSight, setInSight] = useState(false);
	// Behind another tab of its group it is open, but not in sight. The layout says so only on the page.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `tabs` is another object whenever a tab comes to the front.
	useLayoutEffect(
		() => setInSight(isOpen && document.querySelector(`[data-pane="${PANE}"]`) !== null),
		[tabs, isOpen],
	);
	if (tabs === undefined || changes === undefined) return null;
	const sum = sumOf(changes.files, changes.folders);
	if (sum.files === 0) return null;
	const title = t(inSight ? "hideChanges" : "showChanges", sum.files);
	const press = () => {
		if (inSight) tabs.close([PANE]);
		else if (isOpen) tabs.show(PANE);
		else tabs.open({ kind: "part", part });
	};
	return (
		<div className={styles.place} data-at={at} data-subagents-bar={at === "box" ? "" : undefined}>
			<button
				aria-label={title}
				aria-pressed={inSight}
				className={styles.key}
				data-ultimate-changes=""
				data-ultimate-key=""
				onClick={press}
				title={title}
				type="button"
			>
				<CallSplitIcon />
				<Lines {...sum} />
			</button>
		</div>
	);
}
