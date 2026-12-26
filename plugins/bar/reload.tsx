// A load of what landed, for owners, as the loader tells it: coming, loading, and for a while after it ended whether it went
// well. Read from the server each time, so a page whose own code was just loaded anew shows it too. Nothing at all most of the time.
import { useHeld, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type Reload, Reloads } from "../loader/contract.ts";
import styles from "./bar.module.css";
import { Item } from "./item.tsx";
import { useNow } from "./limits.tsx";
import { messages } from "./messages.ts";

const RELOAD = ["reload"] as const;
/**
 * How long a load that went well stays in the bar: whoever looked away for a moment, read a chat or took a call, still
 * sees that it happened, and landings, which come several in an hour, don't keep it there for good. A failed one stays
 * until it is repaired.
 */
const SHOWN = 5 * 60_000;
/** Lines of a failure's reason shown before "Show all". */
const HEAD = 3;

/** What is to show now; `null`: nothing. */
function useReload(): Reload | null {
	const now = useNow();
	const hold = useHeld(Reloads, {}, RELOAD);
	// Refused to whoever is no owner, and missing where the loader is off.
	if (hold.kind !== "ready") return null;
	const { reload } = hold.held.data;
	if (reload === null || (reload.state === "loaded" && now - reload.at > SHOWN)) return null;
	return reload;
}

export function Reloading() {
	const { t } = useMessages(messages);
	const reload = useReload();
	if (reload === null) return null;
	return (
		<Item detail={<Details reload={reload} />} name={t("reloadName")}>
			<Sign reload={reload} />
		</Item>
	);
}

/** On a phone only while it is coming, loads or failed; else it is behind ⋯. */
export function ReloadingPhone() {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const reload = useReload();
	if (!narrow || reload === null || reload.state === "loaded") return null;
	return (
		<Item detail={<Details reload={reload} />} name={t("reloadName")}>
			<Sign narrow reload={reload} />
		</Item>
	);
}

/** `narrow`: without the time, as a phone's bar has little room. */
function Sign({ reload, narrow = false }: { readonly reload: Reload; readonly narrow?: boolean }) {
	const { t } = useMessages(messages);
	const { state, at } = reload;
	return (
		<span className={styles.reload} data-bar-reload={state}>
			{state === "loaded" ? null : <span className={styles.square} />}
			<span>
				{state === "coming"
					? t("reloadComing")
					: state === "loading"
						? t("reloading")
						: state === "loaded"
							? t("reloaded", at)
							: narrow
								? t("reloadFailedShort")
								: t("reloadFailed", at)}
			</span>
		</span>
	);
}

function Details({ reload }: { readonly reload: Reload }) {
	const { t } = useMessages(messages);
	const [all, setAll] = useState(false);
	const { state, since, at, commits, count, plugins, waits, failed, lines } = reload;
	const said = lines.split("\n");
	return (
		<div className={styles.dialog} data-bar-reload-detail={state}>
			<div className={styles.section}>
				<div className={styles.head}>
					{state === "loaded" ? null : <span className={styles.square} data-bar-reload={state} />}
					<span className={styles.bright}>
						{state === "coming"
							? t("reloadComingSince", since)
							: state === "loading"
								? t("reloadingSince", since)
								: state === "loaded"
									? t("reloadedAt", at, at - since)
									: t("reloadFailedAt", at)}
					</span>
				</div>
				{state === "coming" && waits !== "" ? <div>{t("reloadWaits", waits)}</div> : null}
				<div className={styles.wrote}>{t(state === "failed" ? "reloadRepair" : "reloadWhat")}</div>
			</div>
			{state !== "failed" ? null : (
				<div className={styles.section}>
					{failed.length === 0 ? null : <div className={styles.bright}>{t("fails", failed.join(", "))}</div>}
					{lines === "" ? null : (
						<pre className={styles.lines}>{(all ? said : said.slice(0, HEAD)).join("\n")}</pre>
					)}
					{said.length > HEAD ? (
						<button className={styles.link} onClick={() => setAll((was) => !was)} type="button">
							{all ? t("showLess") : t("showAll", said.length)}
						</button>
					) : null}
				</div>
			)}
			{commits.length === 0 ? null : (
				<div className={styles.section}>
					<div className={styles.head}>
						<span className={styles.bright}>
							{t(state === "coming" || state === "loading" ? "brings" : "brought")}
						</span>
					</div>
					<ul className={styles.titles}>
						{commits.map(({ commit, title }) => (
							<li key={commit}>
								<span className={styles.hash}>{commit}</span> {title}
							</li>
						))}
						{count > commits.length ? (
							<li className={styles.more}>{t("andMore", count - commits.length)}</li>
						) : null}
					</ul>
					{plugins.length === 0 ? null : <div>{t("reloadPlugins", plugins.join(", "))}</div>}
				</div>
			)}
		</div>
	);
}
