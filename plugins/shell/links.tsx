// The projects an owner linked with this one, folded behind "Links" as what landed: the other's sign and name, how long ago
// they last wrote and whether a direction is paused, a way to its @ultimate, and for owners the key that ends it. A project
// this reader can't see shows no row.
import { Collapsible, IconButton } from "@earendil-works/elanor-react";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import {
	ConfirmPopover,
	KeyboardArrowDownIcon,
	useHeld,
	useLinks,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { ProjectSign, useProject } from "../branches/contract.web.ts";
import { LinksOf } from "../crew/contract.web.ts";
import { Cross, LinkIcon } from "../shared/icons.tsx";
import { EndedOpened } from "./groups.tsx";
import { messages } from "./messages.ts";
import styles from "./rail.module.css";
import tree from "./tree.module.css";

const HELD = ["links", "owner"] as const;

export function Links({ ultimate, part }: { readonly ultimate: SessionId; readonly part: string }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = usePageSlot(EndedOpened, part);
	const hold = useHeld(LinksOf, { session: ultimate }, HELD);
	if (hold.kind !== "ready") return null;
	const { links, owner } = hold.held.data;
	if (links.length === 0) return null;
	const last = Math.max(...links.map((link) => link.last)) as EpochMs;
	return (
		<Collapsible.Root className={tree.ended} onOpenChange={setOpen} open={open}>
			<Collapsible.Trigger className={tree.label}>
				<KeyboardArrowDownIcon />
				{t("linksTitle")}
				<span className={tree.number}>{links.length}</span>
				{open ? null : <TimeAgo at={last} className={styles.age} />}
			</Collapsible.Trigger>
			<Collapsible.Panel className={tree.finished}>
				{links.map((link) => (
					<Link
						key={link.other}
						end={owner ? (ctx) => hold.held.plain.end({ other: link.other }, ctx) : undefined}
						{...link}
					/>
				))}
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

type LinkProps = {
	readonly other: SessionId;
	readonly project: Parameters<typeof useProject>[0];
	readonly last: EpochMs;
	readonly paused: boolean;
	readonly end: ((ctx: Parameters<Parameters<typeof ConfirmPopover>[0]["onConfirm"]>[0]) => Promise<null>) | undefined;
};

function Link({ other, project, last, paused, end }: LinkProps) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const known = useProject(project);
	if (known === undefined) return null;
	const { name, look } = known;
	return (
		<div className={styles.top} data-ultimate-link={other}>
			<a
				className={tree.repo}
				href={links.href({ kind: "workspace", workspace: other })}
				title={t("linkOpen", name)}
			>
				<span className={tree.repoSign}>
					<ProjectSign look={look} name={name} />
				</span>
				<span className={tree.repoName}>
					<span>{t("worksWith", name)}</span>
				</span>
				<span className={tree.repoEnd}>
					{paused ? <span data-ultimate-link-paused="">{t("linkPaused")}</span> : <LinkIcon />}
					<TimeAgo at={last} />
				</span>
			</a>
			{end === undefined ? null : (
				<ConfirmPopover
					act={t("linkEnd")}
					onConfirm={async (ctx) => {
						await end(ctx);
					}}
					text={t("linkEndText")}
					title={t("linkEndTitle", name)}
					trigger={
						<IconButton
							aria-label={t("linkEndTitle", name)}
							className={styles.add}
							data-ultimate-link-end={other}
							density="compact"
							hierarchy="tertiary"
						>
							<Cross />
						</IconButton>
					}
				/>
			)}
		</div>
	);
}
