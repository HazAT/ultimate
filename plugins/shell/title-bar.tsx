// The window's title bar on a phone: one row with Pi Roam's button for the sidebar, the tabs (tabs.tsx) and the person's
// initial. What else Pi Roam shows there, the connection and the owner's plugins, is behind the initial, with a sign on it.
// Everywhere else, and in the shell of an app that keeps this row's ends for itself, the bar is Pi Roam's.
// Wherever Pi Roam puts its mark to Home at the bar's start, the back key (back.tsx) stands before it.
import { IconButton } from "@earendil-works/elanor-react";
import { ControlPlugins, type PluginsStatus } from "@earendil-works/pi-roam/v1/control";
import {
	ChoiceRow,
	CloudOffIcon,
	CloudSyncIcon,
	ErrorIcon,
	homePath,
	LinkBase,
	PageConnection,
	PersonIcon,
	PublishedWithChangesIcon,
	RowList,
	RowNote,
	RowSheet,
	useHeld,
	useLinkHref,
	useMe,
	useMessages,
	usePageSlot,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import {
	HostKeepsSignIn,
	HostPhoneRail,
	MeModalRoute,
	PersonInitial,
	PluginsApp,
	type TitleBarViewProps,
} from "@earendil-works/pi-roam/v1/web/chrome";
import { RailOpenItem } from "@earendil-works/pi-roam/v1/web/coding";
import { useHostedView, useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { type ComponentType, type ReactNode, useLayoutEffect, useState } from "react";
import { BackKey } from "./back.tsx";
import { useInWords } from "./marks.tsx";
import { messages } from "./messages.ts";
import { shellPlugin } from "./plugin.ts";
import { Total } from "./tabs-now.ts";
import styles from "./title-bar.module.css";

/** The id of the tabs among the bar's items. */
export const TABS_ITEM = shellPlugin.id("tabs");

/** Whether our bar is there to take the tabs: without it they stay a strip over the chat. */
const TakesTabs = shellPlugin.pageSlot<boolean>("bar-takes-tabs", { initial: false });

/** Whether the tabs drawn here go into the title bar; never those of a session another app shows in a pane. */
export function useTabsInBar(): boolean {
	const [takes] = usePageSlot(TakesTabs);
	const hosted = useHostedView();
	return takes && !hosted;
}

export function OurTitleBar(props: TitleBarViewProps) {
	const { BuiltIn, form, items, title, account, connection } = props;
	// Where Pi Roam leads Home from the bar's start, the page has no way back of its own: the back key stands before it.
	const home =
		props.home == null ? null : (
			<>
				<BackKey form={form} />
				{props.home}
			</>
		);
	const framed = useRegistry(LinkBase) != null;
	const keepsSignIn = useRegistry(HostKeepsSignIn) === true;
	const keepsRail = useRegistry(HostPhoneRail) != null;
	const ours = form === "phone" && !framed && !keepsSignIn && !keepsRail;
	const [, take] = usePageSlot(TakesTabs);
	useLayoutEffect(() => {
		take(ours);
		return () => take(false);
	}, [ours, take]);
	if (!ours) return <BuiltIn {...props} home={home} />;
	const tabs = items.find(({ id }) => id === TABS_ITEM);
	const isBurger = ({ id }: (typeof items)[number]) => id === RailOpenItem;
	const others = tabs === undefined ? [] : items.filter((item) => item !== tabs && !isBurger(item));
	return (
		<BuiltIn
			{...props}
			account={
				<Me account={account} connection={connection}>
					{others.map(({ id, node }, at) => (
						<div className={styles.other} key={id ?? at}>
							{node}
						</div>
					))}
				</Me>
			}
			connection={null}
			home={home}
			items={tabs === undefined ? items : items.filter(isBurger)}
			plugins={<InWords />}
			title={
				tabs === undefined ? (
					title
				) : (
					<div className={styles.tabs} data-ultimate-bar-tabs="">
						{tabs.node}
					</div>
				)
			}
		/>
	);
}

/** What is drawn on the button that opens the sidebar (rail.module.css), in words for those who listen. */
function InWords() {
	const inWords = useInWords();
	const [total] = usePageSlot(Total);
	const words = inWords(total);
	return words === undefined ? null : <span className={styles.said}>{words}</span>;
}

/** Something the bar has to say. */
type Status = {
	readonly id: string;
	readonly text: string;
	readonly Icon: ComponentType;
	readonly tone: "error" | "warning" | "quiet";
	readonly href?: string;
};

const PLUGINS = ["status"] as const;

/** What is to be said now, the most urgent first. */
function useStatuses(): readonly Status[] {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	const connection = useRegistry(PageConnection);
	const me = useMe();
	const plugins = useHeld(ControlPlugins, me?.kind === "person" && me.owner ? {} : undefined, PLUGINS);
	const now: PluginsStatus = plugins.kind === "ready" ? plugins.held.data.status : { kind: "none" };
	const failed = now.kind === "failed" || now.kind === "policy";
	return [
		...(connection === "waiting"
			? [{ id: "connection", text: t("offline"), Icon: CloudOffIcon, tone: "error" as const }]
			: connection === "connecting"
				? [{ id: "connection", text: t("connecting"), Icon: CloudSyncIcon, tone: "warning" as const }]
				: []),
		...(now.kind === "none"
			? []
			: [
					{
						id: "plugins",
						text: t("pluginsAre", now),
						Icon: failed ? ErrorIcon : PublishedWithChangesIcon,
						tone: failed ? ("error" as const) : ("quiet" as const),
						href: href(homePath([], PluginsApp)),
					},
				]),
	];
}

type MeProps = Pick<TitleBarViewProps, "account" | "connection"> & {
	/** The page's other controls, which the tabs leave no room for. */
	readonly children: readonly ReactNode[];
};

/** The person's initial. It leads to their settings, as Pi Roam's; with something to say, first to a sheet with that. */
function Me({ account, connection, children }: MeProps) {
	const { t } = useMessages(messages);
	const me = useMe();
	const statuses = useStatuses();
	const modal = useModalRouteHref();
	const [open, setOpen] = useState(false);
	if (me?.kind !== "person")
		return (
			<>
				{connection}
				{account}
			</>
		);
	const [first] = statuses;
	const tone = first?.tone ?? (children.length > 0 ? "quiet" : undefined);
	const said = statuses.map(({ text }) => text).join(", ");
	return (
		<span className={styles.me} data-ultimate-me={tone ?? ""}>
			<output aria-live="polite" className={styles.said}>
				{said}
			</output>
			{tone === undefined && !open ? (
				account
			) : (
				<IconButton
					aria-haspopup="dialog"
					aria-label={said === "" ? me.name : `${me.name}, ${said}`}
					className={styles.button}
					hierarchy="tertiary"
					onClick={() => setOpen(true)}
				>
					<PersonInitial name={me.name} size="small" />
					{tone === undefined ? null : (
						<span aria-hidden className={styles.sign} data-tone={tone}>
							{first === undefined || tone === "quiet" ? null : <first.Icon />}
						</span>
					)}
				</IconButton>
			)}
			{open ? (
				<RowSheet Icon={PersonIcon} line={null} onClose={() => setOpen(false)} title={me.name}>
					{() => (
						<>
							{statuses.map(({ id, text, Icon, href }) =>
								href === undefined ? (
									<RowNote Icon={Icon} key={id}>
										{text}
									</RowNote>
								) : null,
							)}
							{children}
							<RowList>
								{statuses.map(({ id, text, Icon, href }) =>
									href === undefined ? null : <ChoiceRow href={href} Icon={Icon} key={id} name={text} />,
								)}
								<ChoiceRow href={modal(MeModalRoute)} Icon={PersonIcon} name={t("yourSettings")} />
							</RowList>
						</>
					)}
				</RowSheet>
			) : null}
		</span>
	);
}
