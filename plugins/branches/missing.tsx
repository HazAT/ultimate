// Under a new session's message box in a project without a repository: what that means, and the form that adds one.
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { AddThing, CallSplitIcon, useMessages, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { guarded } from "../shared/guard.tsx";
import { PlaceNote } from "../shared/place-note.tsx";
import { RepositoryKind } from "./contract.ts";
import { messages } from "./messages.ts";

const READ = ["info", "makes"] as const;
const NOTHING = { info: undefined, makes: undefined };

export const MissingRepository = guarded("the note about a repository", ({ where }: ComposerButtonProps) =>
	where.session === undefined ? <At place={where.workspace} /> : null,
);

function At({ place }: { readonly place: ComposerButtonProps["where"]["workspace"] }) {
	const { t } = useMessages(messages);
	const hold = useWorkspace(place, READ);
	const list = useThings(place, { kind: RepositoryKind });
	const [adding, setAdding] = useState(false);
	// Both are got at once: Pi Roam warns of a member read and never used.
	const { info, makes } = hold.kind === "ready" ? hold.held.data : NOTHING;
	const missing = list.kind === "ready" && list.rows.length === 0;
	// Whoever can't add one can't do anything about it either: agents tell them once it matters.
	const offered = makes?.includes(RepositoryKind.name) === true;
	const may = offered && info?.present === true && info.kind === Project.name;
	if (!may || (!missing && !adding)) return null;
	const close = () => setAdding(false);
	return (
		<>
			<PlaceNote
				act={{ label: t("addRepository"), run: () => setAdding(true) }}
				Icon={CallSplitIcon}
				line={t("missingLine")}
				name="no-repository"
				title={t("missing")}
			/>
			{adding ? (
				<AddThing onAdded={close} onClose={close} start={{ kind: RepositoryKind.name }} workspace={place} />
			) : null}
		</>
	);
}
