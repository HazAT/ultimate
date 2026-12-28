// A finished branch's chat stays readable until its session is archived (`READABLE_MS`), but takes no more messages: its
// worktree is gone. A note stands where the message box was, in its subagents' and threads' too. Only the page holds
// this; nobody else writes there but people.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ArchiveIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SessionComposerProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComponentType } from "react";
import { Guard } from "../shared/guard.tsx";
import { PlaceNote } from "../shared/place-note.tsx";
import { archivedAt } from "./contract.ts";
import { messages } from "./messages.ts";
import { useBranchOf } from "./use-branch.ts";

type Props = SessionComposerProps & { readonly BuiltIn: ComponentType<SessionComposerProps> };

export function ComposerOfFinished({ BuiltIn, ...props }: Props) {
	return (
		<Guard fallback={<BuiltIn {...props} />} what="the note of a finished branch">
			<Finished {...props} BuiltIn={BuiltIn} />
		</Guard>
	);
}

function Finished({ BuiltIn, ...props }: Props) {
	const { t } = useMessages(messages);
	const session = props.session as SessionId;
	const branch = useBranchOf(session, session);
	if (branch === "loading") return null;
	const at = branch === undefined ? undefined : archivedAt(branch);
	// Past it, or restored by a person after its archive: as any session.
	if (branch === undefined || at === undefined || at <= Date.now()) return <BuiltIn {...props} />;
	return (
		<PlaceNote
			Icon={ArchiveIcon}
			line={t("readOnlyLine", at)}
			name="read-only"
			title={t(branch.state === "landed" ? "readOnlyLanded" : "readOnlyConcluded")}
		/>
	);
}
