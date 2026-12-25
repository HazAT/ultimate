// How much of the plan is used: a bar per limit the command reported, and how old that is.
import { Meter } from "@earendil-works/elanor-react";
import { NO_TIME } from "@earendil-works/pi-roam/v1";
import { RowHeading, RowList, RowNote, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import type { UsageReading, UsageWindow } from "./contract.ts";
import { messages } from "./messages.ts";
import { standing } from "./usage.ts";
import styles from "./usage-rows.module.css";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function UsageRows({ usage, credits }: { readonly usage: UsageReading; readonly credits: boolean }) {
	const { t, locale } = useMessages(messages);
	const now = useNow();
	const counts = t(credits ? "counts" : "countsAndStops");
	return (
		<>
			<RowHeading>{t("usage")}</RowHeading>
			{usage.at === NO_TIME ? (
				<RowNote data={{ "data-claude-usage": "none" }}>
					{t("noUsage")} {counts}
				</RowNote>
			) : (
				<>
					<RowList data={{ "data-claude-usage": String(usage.at) }}>
						{usage.windows.map((window) => (
							<Limit key={window.name} now={now} window={window} />
						))}
					</RowList>
					<RowNote>
						{now - usage.at < MINUTE ? t("readNow") : t("read", ago(now - usage.at, locale))} {counts}
					</RowNote>
				</>
			)}
		</>
	);
}

function Limit({ window, now }: { readonly window: UsageWindow; readonly now: number }) {
	const { t } = useMessages(messages);
	const { kind, share } = standing(window, now);
	const said = kind === "reset" ? t("hasReset") : kind === "reached" ? t("reached") : t("used", share);
	const { resetsAt } = window;
	return (
		<li className={styles.row} data-claude-limit={window.name} data-standing={kind}>
			<Meter.Root
				aria-valuetext={said}
				className={styles.meter}
				semantic={kind === "reached" ? "negative" : kind === "warning" ? "warning" : "neutral"}
				value={share * 100}
			>
				<Meter.Label>{t("limit", window.name)}</Meter.Label>
				<span className={styles.value} data-reached={kind === "reached" ? "" : undefined}>
					{said}
				</span>
				<Meter.Track className={styles.track}>
					<Meter.Indicator className={styles.fill} />
				</Meter.Track>
				{kind === "reset" || resetsAt === NO_TIME ? null : (
					<span className={styles.reset}>{t(resetsAt - now < DAY ? "resetsToday" : "resets", resetsAt)}</span>
				)}
			</Meter.Root>
		</li>
	);
}

/** `ms`, at least a minute, as its largest whole unit: "3 minutes ago". */
function ago(ms: number, locale: string | undefined): string {
	const format = new Intl.RelativeTimeFormat(locale);
	if (ms < HOUR) return format.format(-Math.floor(ms / MINUTE), "minute");
	return ms < DAY ? format.format(-Math.floor(ms / HOUR), "hour") : format.format(-Math.floor(ms / DAY), "day");
}

/** The time, again each minute. */
function useNow(): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), MINUTE);
		return () => clearInterval(timer);
	}, []);
	return now;
}
