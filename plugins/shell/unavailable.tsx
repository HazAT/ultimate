// What the page shows where Pi Roam says "Not available": a chat or thing this reader may not open, or one archived or
// gone. Pi Roam tells none of these apart and names nothing; a branch of a project the reader sees is named here, as
// its project says what became of it. Pi Roam draws no app around it, so the sidebar isn't there: Back,
// and Home or the chat that started the branch, lead out.
import { Button, ButtonLink } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	homePath,
	LockIcon,
	useLinkHref,
	useLinks,
	useMe,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type PageShown, useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import type { ComponentType, ReactNode } from "react";
import type { Branch } from "../branches/contract.ts";
import { TiledLabel, useBranchOf } from "../branches/contract.web.ts";
import { unmarked } from "../shared/first-words.ts";
import { Guard } from "../shared/guard.tsx";
import { messages } from "./messages.ts";
import styles from "./unavailable.module.css";

type Props = { readonly page: PageShown; readonly current: boolean };

/** Pi Roam's page view, but ours where it says "Not available". */
export function PageWithUnavailable({ BuiltIn, ...props }: Props & { readonly BuiltIn: ComponentType<Props> }) {
	if (props.page.kind !== "unavailable") return <BuiltIn {...props} />;
	return (
		<Guard fallback={<BuiltIn {...props} />} what="the page that says Not available">
			<Unavailable />
		</Guard>
	);
}

function Unavailable() {
	const route = useRoute();
	const at = route.kind === "target" && route.target.kind === "workspace" ? route : undefined;
	// A session's project is the place right above it.
	const project = at?.path.at(-2);
	return project === undefined || at === undefined ? (
		<Said branch={undefined} />
	) : (
		<OfProject project={project as SessionId} session={at.target.workspace} />
	);
}

/** Said of a session in `project`: its branch, once the project tells whether it is one that ended. */
function OfProject({ project, session }: { readonly project: SessionId; readonly session: string }) {
	const found = useBranchOf(project, session);
	if (found === "loading") return null;
	const ended = found !== undefined && (found.state === "landed" || found.state === "closed");
	return <Said branch={ended ? found : undefined} />;
}

function Said({ branch }: { readonly branch: Branch | undefined }) {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	// A page opened from a link elsewhere has nothing to go back to.
	const back = history.length > 1;
	const home = (
		<ButtonLink hierarchy="primary" href={href(homePath([]))}>
			{t("unavailableHome")}
		</ButtonLink>
	);
	return (
		<div className={styles.page} data-ultimate-unavailable="">
			<div className={styles.column}>
				<h2 className={styles.head}>
					<LockIcon aria-hidden className={styles.lock} />
					{t("notAvailable")}
				</h2>
				{branch ? (
					<p className={styles.what}>
						<TiledLabel {...branch} />
						<span>{branch.title}</span>
					</p>
				) : null}
				<p className={styles.why}>
					{branch
						? t(branch.state === "landed" ? "unavailableLanded" : "unavailableConcluded")
						: t(owner ? "unavailableForOwner" : "unavailableForOthers")}
				</p>
				<div className={styles.keys}>
					{branch?.startedBy ? <ToStarter home={home} session={branch.startedBy} /> : home}
					{back ? (
						<Button hierarchy="secondary" onClick={() => history.back()}>
							{t("unavailableBack")}
						</Button>
					) : null}
				</div>
			</div>
		</div>
	);
}

const INFO = ["info"] as const;

/** The chat that started the branch, mostly its project's @ultimate, by its name; Home where that one is gone too. */
function ToStarter({ session, home }: { readonly session: SessionId; readonly home: ReactNode }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const hold = useWorkspace(session, INFO);
	if (hold.kind === "loading") return null;
	const info = hold.kind === "ready" ? hold.held.data.info : undefined;
	if (!info?.present) return home;
	return (
		<ButtonLink hierarchy="primary" href={links.href({ kind: "workspace", workspace: session })}>
			{t("unavailableOpen", unmarked(info.name))}
		</ButtonLink>
	);
}
