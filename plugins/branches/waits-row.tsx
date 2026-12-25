// The branch that a chat's own branch waits for, as a row of the card above its message box (`ultimate.subagents`).
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import { unmarked } from "../shared/first-words.ts";
import { Hourglass } from "../shared/icons.tsx";
import { Section } from "../shared/section-card.tsx";
import { type Branch, RepositoryKind } from "./contract.ts";
import { Label } from "./label.tsx";
import { messages } from "./messages.ts";
import styles from "./news-card.module.css";
import { BranchLink } from "./news-card.tsx";
import { useRepository } from "./use-branch.ts";

const BRANCHES = ["branches"] as const;

/** What the branch of `session` waits for: `null` for one the reader may not see, `undefined` where it waits for none. */
export function useWaitsFor(session: SessionId): Branch | null | undefined {
	const { repository } = useRepository(session);
	const hold = useThing(RepositoryKind, session, repository, BRANCHES);
	if (hold.kind !== "ready") return undefined;
	const { rows } = hold.held.data.branches;
	const own = rows.find((each) => each.session === session);
	if (own === undefined || own.waitsFor === null) return undefined;
	return rows.find(({ branch }) => branch === own.waitsFor) ?? null;
}

export function WaitsRow({ branch }: { readonly branch: Branch | null }) {
	const { t } = useMessages(messages);
	const title = branch === null ? t("waitsOther") : unmarked(branch.title);
	return (
		<Section
			detail={<span title={title}>{title}</span>}
			end={branch?.session ? <BranchLink session={branch.session} /> : null}
			Icon={Hourglass}
			label={
				<span className={styles.waits}>
					{t("waitsRow")}
					{branch === null ? null : <Label {...branch} />}
				</span>
			}
		/>
	);
}
