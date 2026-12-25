// Our own items: agents at work with the tokens per second they write, and what was used.
import { BUILT_IN_PROVIDERS, COMPATIBLE_NAME, COMPATIBLE_TYPE } from "@earendil-works/pi-roam/v1/providers";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { dollars, short } from "../shared/figures.ts";
import styles from "./bar.module.css";
import { Numbers, type Used } from "./contract.ts";
import type { BarItemProps } from "./contract.web.ts";
import { Item } from "./item.tsx";
import { messages } from "./messages.ts";

const NOW = ["agents", "history"] as const;
const USED = ["used", "sessions", "unread", "deleted"] as const;
const READINGS = 30;

export function Agents({ project }: BarItemProps) {
	const { t, locale } = useMessages(messages);
	const hold = useHeld(Numbers, { project: project ?? "" }, NOW);
	if (hold.kind !== "ready") return null;
	const { agents, history } = hold.held.data;
	const rate = (history.at(-1) ?? 0).toLocaleString(locale);
	return (
		<Item
			detail={
				<>
					<div>{t("atWork", agents)}</div>
					<div>{t("rate", rate)}</div>
					<p className={styles.note}>{t("rateNote")}</p>
				</>
			}
			name={t("agentsName")}
		>
			<span className={styles.agents}>{t("agents", agents)}</span>
			<Sparkline values={history} />
			<span className={styles.rate}>{rate} tok/s</span>
		</Item>
	);
}

function Sparkline({ values }: { readonly values: readonly number[] }) {
	const top = Math.max(1, ...values);
	const points = values.map((each, at) => {
		const x = ((READINGS - values.length + at) * 30) / (READINGS - 1);
		return `${x.toFixed(1)},${(9.5 - (each / top) * 9).toFixed(1)}`;
	});
	return (
		<svg aria-hidden="true" className={styles.spark} height="10" viewBox="0 0 30 10" width="30">
			<polyline fill="none" points={points.join(" ")} stroke="currentColor" strokeLinejoin="round" />
		</svg>
	);
}

export function Spent({ project }: BarItemProps) {
	const { t, locale } = useMessages(messages);
	const hold = useHeld(Numbers, { project: project ?? "" }, USED);
	if (hold.kind !== "ready") return null;
	const { used, sessions, unread, deleted } = hold.held.data;
	const all = (pick: (used: Used) => number) => used.reduce((sum, each) => sum + pick(each.used), 0);
	const cost = all((each) => each.cost);
	const lines = used.toSorted((a, b) => b.used.cost - a.used.cost);
	return (
		<Item
			detail={
				<>
					{used.length === 0 ? (
						t("nothing")
					) : (
						<table className={styles.table}>
							<thead>
								<tr>
									<td />
									<th scope="col">{t("sent")}</th>
									<th scope="col">{t("written")}</th>
									<th scope="col">{t("price")}</th>
								</tr>
							</thead>
							<tbody>
								{lines.map(({ provider, plan, used }) => (
									<tr key={provider}>
										<th scope="row">{provider === "" ? t("tools") : nameOf(provider)}</th>
										<td>↑{short(sentOf(used), locale)}</td>
										<td>↓{short(used.output, locale)}</td>
										<td>
											{dollars(used.cost, 2, locale)}
											{plan ? ` ${t("plan")}` : ""}
										</td>
									</tr>
								))}
								{used.length < 2 ? null : (
									<tr>
										<th scope="row">{t("total")}</th>
										<td>↑{short(all(sentOf), locale)}</td>
										<td>
											↓
											{short(
												all((each) => each.output),
												locale,
											)}
										</td>
										<td>{dollars(cost, 2, locale)}</td>
									</tr>
								)}
							</tbody>
						</table>
					)}
					<p className={styles.note}>
						{t("priceNote")}
						{used.some(({ plan }) => plan) ? ` ${t("planNote")}` : ""}
					</p>
					<p className={styles.note}>
						{t("sessions", t(project === undefined ? "everywhere" : "here"), sessions)}
						{deleted > 0 ? ` ${t("deleted", deleted)}` : ""}
						{unread > 0 ? ` ${t("unread", unread)}` : ""}
					</p>
				</>
			}
			name={t("usedName")}
		>
			<span>
				↑{short(all(sentOf), locale)} ↓
				{short(
					all((each) => each.output),
					locale,
				)}
			</span>
			<span>≈{dollars(cost, cost < 100 ? 2 : 0, locale)}</span>
		</Item>
	);
}

/** What a request sent, from the cache or not. */
const sentOf = ({ input, cacheRead, cacheWrite }: Used) => input + cacheRead + cacheWrite;

/** A provider as people know it; one no list names is called by its type. */
const nameOf = (type: string) => NAMES.get(type) ?? type;
const NAMES = new Map<string, string>([
	...BUILT_IN_PROVIDERS.map(({ providerType, name }) => [providerType, name] as const),
	[COMPATIBLE_TYPE, COMPATIBLE_NAME],
	["claude-code", "Claude Code"],
]);
