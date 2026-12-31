// A load of what landed, for owners, as the loader tells it: a sign whose colour says whether it is coming, loads, went well
// or failed, and whose tooltip says when. Read from the server each time, so a page whose own code was just loaded anew shows it too.
import { RefreshIcon, useHeld, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type Reload, Reloads } from "../loader/contract.ts";
import { useNow } from "../shared/now.ts";
import styles from "./bar.module.css";
import { Item } from "./item.tsx";
import { messages } from "./messages.ts";

const RELOAD = ["reload"] as const;
/**
 * How long the sign of a load that went well stays in the text's full colour before it turns grey like the rest of the bar:
 * whoever looked away for a moment still sees that it just happened, and landings, which come several in an hour, don't
 * keep it bright for good.
 */
const FRESH = 5 * 60_000;
/** Lines of a failure's reason shown before "Show all". */
const HEAD = 3;

/** The newest load; `null`: none since the server started, or no loader. */
function useReload(): Reload | null {
	const hold = useHeld(Reloads, {}, RELOAD);
	// Refused to whoever is no owner, and missing where the loader is off.
	return hold.kind === "ready" ? hold.held.data.reload : null;
}

export function Reloading() {
	const reload = useReload();
	return reload === null ? null : <Sign reload={reload} />;
}

/** On a phone only while it is coming, loads or failed; else it is behind ⋯. */
export function ReloadingPhone() {
	const narrow = useNarrowViewport();
	const reload = useReload();
	if (!narrow || reload === null || reload.state === "loaded") return null;
	return <Sign reload={reload} />;
}

/** Pi Roam's refresh sign, its state in its colour; hovered it says when, pressed it shows all of it. */
function Sign({ reload }: { readonly reload: Reload }) {
	const { t } = useMessages(messages);
	const now = useNow();
	const { state, at } = reload;
	const head = useHead();
	const fresh = state === "loaded" && now - at < FRESH;
	const step = useStep();
	const narrow = useNarrowViewport();
	return (
		<Item detail={<Details reload={reload} />} name={t("reloadName")} title={head(reload)}>
			<span className={styles.reload} data-bar-reload={shownState(reload)} data-fresh={fresh || undefined}>
				<RefreshIcon />
			</span>
			{reload.step === "" || (narrow && reload.step !== "copy") ? null : (
				<span className={styles.step}>{narrow ? t("reloadDone", reload.done) : step(reload)}</span>
			)}
		</Item>
	);
}

/** How the sign shows `reload`: a load that copies its data or installs its packages first runs already. */
const shownState = ({ state, step }: Reload) => (step === "" ? state : "loading");

/** The step a load is at, in a few words beside the sign. */
function useStep() {
	const { t } = useMessages(messages);
	return ({ step, done }: Reload) =>
		step === "copy" ? t("reloadCopy", done) : step === "packages" ? t("reloadPackages") : t("reloadApply");
}

/** The step a load is at, in a sentence. */
function useStepLong() {
	const { t } = useMessages(messages);
	return ({ step, done }: Reload) =>
		step === "copy"
			? t("reloadCopyLong", done)
			: step === "packages"
				? t("reloadPackagesLong")
				: t("reloadApplyLong");
}

/** What a load is, in a line: the dialog's head and the sign's tooltip. */
function useHead() {
	const { t } = useMessages(messages);
	const long = useStepLong();
	return (reload: Reload) => {
		const { state, since, at, waits, step } = reload;
		return step !== "" && state === "coming"
			? long(reload)
			: state === "coming"
				? `${t("reloadComingSince", since)}${waits === "" ? "" : `. ${t("reloadWaits", waits)}`}`
				: state === "loading"
					? `${t("reloadingSince", since)}. ${long(reload)}`
					: state === "loaded"
						? t("reloadedAt", at, at - since)
						: t("reloadFailedAt", at);
	};
}

function Details({ reload }: { readonly reload: Reload }) {
	const { t } = useMessages(messages);
	const head = useHead();
	const [all, setAll] = useState(false);
	const { state, commits, count, plugins, waits, failed, lines } = reload;
	const said = lines.split("\n");
	return (
		<div className={styles.dialog} data-bar-reload-detail={state}>
			<div className={styles.section}>
				<div className={styles.head}>
					<span className={styles.reload} data-bar-reload={shownState(reload)}>
						<RefreshIcon />
					</span>
					<span className={styles.bright}>{head({ ...reload, waits: "" })}</span>
				</div>
				{state === "coming" && reload.step === "" && waits !== "" ? <div>{t("reloadWaits", waits)}</div> : null}
				<div className={styles.wrote}>{t(state === "failed" ? "reloadRepair" : "reloadWhat")}</div>
			</div>
			{state !== "failed" ? null : (
				<div className={styles.section}>
					{failed.length === 0 ? null : <div className={styles.bright}>{t("reloadFails", failed.join(", "))}</div>}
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
