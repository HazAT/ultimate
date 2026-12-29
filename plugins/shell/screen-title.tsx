// What a page is called in the title bar while the sidebar is out of view. The repository's page is the lander's, as its row in
// the sidebar says, and what our plugins make is named in the page's language; every other name is Pi Roam's to say.
import { useKindIcon, useLocate, useMessages, useNames } from "@earendil-works/pi-roam/v1/web";
import { TitleBarTitle } from "@earendil-works/pi-roam/v1/web/chrome";
import type { CodingScreenTitleProps } from "@earendil-works/pi-roam/v1/web/coding";
import { RepositoryKind } from "../branches/contract.ts";
import { Merge } from "../shared/icons.tsx";
import { messages } from "./messages.ts";
import { useOwnNames } from "./own-names.ts";
import styles from "./title-bar.module.css";

export function OurScreenTitle({ shows, BuiltIn }: CodingScreenTitleProps) {
	const { t } = useMessages(messages);
	const names = useNames();
	const nameOf = useOwnNames();
	const iconOf = useKindIcon();
	const located = useLocate(shows.kind === "focus" ? shows.target : { kind: "workspace", workspace: shows.session });
	if (
		shows.kind !== "focus" ||
		located.kind !== "ready" ||
		located.placement === "people" ||
		located.placement === "group" ||
		located.placement === "workspace"
	)
		return <BuiltIn shows={shows} />;
	const { kind, name } = located.row;
	const isLander = kind === RepositoryKind.name;
	const title = isLander ? t("lander") : nameOf(kind, name);
	if (!isLander && title === name) return <BuiltIn shows={shows} />;
	const Icon = isLander ? Merge : iconOf(kind);
	const place = located.path.at(-1);
	return (
		<TitleBarTitle
			icon={
				<span className={styles.mark} data-lander={isLander ? "" : undefined}>
					<Icon />
				</span>
			}
			subtitle={place && names.place(place.kind, place.name)}
			title={<span className={styles.name}>{title}</span>}
		/>
	);
}
