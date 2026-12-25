// How much of a subscription's limits is used: the week's always, and beside it another one that is nearer its end.
import { idOf, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { useMessages, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { ClaudeModels, type UsageWindow } from "../claude-code/contract.ts";
import styles from "./bar.module.css";
import type { BarItemProps } from "./contract.web.ts";
import { Item } from "./item.tsx";
import { messages } from "./messages.ts";

const USAGE = ["usage", "cli"] as const;
const INFO = ["info"] as const;
const WEEK = "seven_day";
const MINUTE = 60_000;
/** An older reading is dimmed. */
const STALE = 6 * 60 * MINUTE;

export function Limits({ project }: BarItemProps) {
	const { t, locale } = useMessages(messages);
	const now = useNow();
	const pi = useWorkspace(project === undefined ? PI_WORKSPACE : undefined, INFO);
	const place = project ?? (pi.kind === "ready" ? pi.held.data.info.workspace : PI_WORKSPACE);
	const list = useThings(place, { kind: ClaudeModels });
	// All of them share the one command and its login, so each tells the same.
	const row = list.kind === "ready" ? list.rows.find((each) => each.available && !each.hidden) : undefined;
	const known = row !== undefined && place !== PI_WORKSPACE;
	const hold = useThing(ClaudeModels, place, known ? idOf(ClaudeModels, row) : undefined, USAGE);
	if (hold.kind !== "ready") return null;
	const { usage, cli } = hold.held.data;
	if (usage.windows.length === 0) return null;
	const limits = usage.windows
		.map((limit) => ({ ...limit, ...standing(limit, now) }))
		.toSorted((a, b) => rank(a) - rank(b) || b.share - a.share);
	const week = limits.find(({ name }) => name === WEEK);
	const [nearest] = limits.toSorted((a, b) => b.share - a.share);
	const shown = limits.filter((each) => each === week || (each === nearest && each.share > (week?.share ?? -1)));
	return (
		<Item
			detail={
				<div className={styles.limits}>
					<div className={styles.plan}>
						<span>Claude Code</span>
						<span>{cli.plan}</span>
						<span>{ago(now - usage.at, locale)}</span>
					</div>
					{limits.map((each) => (
						<div data-limit={each.name} data-tone={each.tone} key={each.name}>
							<div className={styles.limit}>
								<span>{t("limit", each.name)}</span>
								<Said limit={each} />
							</div>
							<Gauge share={each.share} />
							{each.tone === "reset" || each.resetsAt === 0 ? null : (
								<div>{t("resetsIn", each.resetsAt, each.resetsAt - now)}</div>
							)}
						</div>
					))}
					<p className={styles.note}>{t("limitsNote")}</p>
				</div>
			}
			name={t("limitsName")}
		>
			{shown.map((each) => (
				<span
					className={styles.chip}
					data-stale={now - usage.at > STALE || undefined}
					data-tone={each.tone}
					key={each.name}
				>
					{t("limit", each.name)}
					<Gauge share={each.share} />
					<Said limit={each} />
				</span>
			))}
		</Item>
	);
}

type Standing = {
	readonly tone: "reset" | "normal" | "warning" | "error";
	readonly share: number;
	readonly full: boolean;
};

/** How `limit` stands at `now`. Once it started over nobody knows, until the next answer. */
function standing({ used, reached, resetsAt }: UsageWindow, now: number): Standing {
	if (resetsAt !== 0 && resetsAt <= now) return { tone: "reset", share: 0, full: false };
	if (reached) return { tone: "error", share: 1, full: true };
	// Never "100%" of a limit that isn't reached.
	const share = Math.min(0.99, Math.round(used * 100) / 100);
	return { tone: share >= 0.95 ? "error" : share >= 0.8 ? "warning" : "normal", share, full: false };
}

const rank = ({ name }: UsageWindow) => (name === WEEK ? 0 : name.startsWith(WEEK) ? 1 : 2);

function Said({ limit: { tone, share, full } }: { readonly limit: Standing }) {
	const { t } = useMessages(messages);
	return (
		<span className={styles.said}>
			{tone === "reset" ? t("hasReset") : full ? t("reached") : t("percent", share)}
		</span>
	);
}

function Gauge({ share }: { readonly share: number }) {
	return (
		<span aria-hidden="true" className={styles.gauge}>
			<span style={{ inlineSize: `${share * 100}%` }} />
		</span>
	);
}

/** "3 minutes ago". */
function ago(ms: number, locale: string | undefined): string {
	const minutes = Math.max(0, Math.floor(ms / MINUTE));
	const [count, unit] =
		minutes < 60
			? [minutes, "minute" as const]
			: minutes < 1440
				? [Math.floor(minutes / 60), "hour" as const]
				: [Math.floor(minutes / 1440), "day" as const];
	return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-count, unit);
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
