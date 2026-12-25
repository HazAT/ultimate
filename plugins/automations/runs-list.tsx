// What an automation found: a line for its newest run in the list, and its runs, each kind with a sign and a look of its
// own. A run opens to the news as others wrote it.
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, type ReactNode, useId, useState } from "react";
import { EventCode } from "../shared/event-card.tsx";
import { Alert, Chevron, CircleDashed, Flag, Hourglass, Mail, Note, Out } from "../shared/icons.tsx";
import type { Last, News, Outcome, Run } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./runs-list.module.css";

const SIGNS: Record<Outcome, ComponentType> = {
	nothing: CircleDashed,
	judging: Hourglass,
	noise: Mail,
	update: Note,
	relevant: Flag,
	passed: Flag,
	failed: Alert,
};

/** The hour alone today, else with the day. */
export function timeIn(locale: string | undefined, at: EpochMs): string {
	const today = new Date(at).toDateString() === new Date().toDateString();
	return new Intl.DateTimeFormat(
		locale,
		today ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" },
	).format(at);
}

/** The newest run, in the list of automations. */
export function LastLine({
	last,
	failures,
	time,
}: {
	readonly last: Last;
	readonly failures: number;
	readonly time: string;
}) {
	const { t } = useMessages(messages);
	const { outcome, line } = last;
	const Sign = SIGNS[outcome];
	return (
		<span className={styles.last} data-automations-last={outcome} data-outcome={outcome}>
			<Sign />
			<span className={styles.lastWords}>
				<span className={styles.state}>{outcome === "failed" ? t("failures", failures) : t(outcome)}</span>
				<span>{` · ${time}`}</span>
				{line === "" ? null : <span className={styles.lastLine}>{line}</span>}
			</span>
		</span>
	);
}

export function RunRow({ run, locale }: { readonly run: Run; readonly locale: string | undefined }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const panel = useId();
	const { outcome, line, news, more, times, sentAt } = run;
	const Sign = SIGNS[outcome];
	const [first, last] = [times[0]!, times.at(-1)!];
	const when = times.length === 1 ? timeIn(locale, first) : `${timeIn(locale, first)} – ${timeIn(locale, last)}`;
	const isQuiet = outcome === "nothing";
	const facts = [
		when,
		...(isQuiet || times.length > 1 ? [t("checks", times.length)] : []),
		...(sentAt === null ? [] : [t("woke")]),
	];
	const said = outcome === "passed" ? titlesOf(news) : line;
	return (
		<li className={styles.run} data-automations-run-outcome={outcome} data-outcome={outcome}>
			<button
				aria-controls={open ? panel : undefined}
				aria-expanded={open}
				className={styles.head}
				onClick={() => setOpen(!open)}
				type="button"
			>
				<Sign />
				<span className={styles.words}>
					<span className={styles.top}>
						<span className={styles.state}>{t(outcome)}</span>
						<span className={styles.facts}>{facts.join(" · ")}</span>
					</span>
					{said === "" ? null : <span className={styles.line}>{said}</span>}
				</span>
				<Chevron />
			</button>
			{open ? (
				<div className={styles.panel} id={panel}>
					{outcome === "passed" && line !== "" ? <p className={styles.quiet}>{t("unjudged", line)}</p> : null}
					{outcome === "failed" ? <EventCode>{line}</EventCode> : null}
					{news.map((one, at) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: a run's news never changes its order.
						<Piece key={at} news={one} />
					))}
					{more === 0 ? null : <p className={styles.quiet}>{t("moreNews", more)}</p>}
					{times.length > 1 || isQuiet ? (
						<Times label={t("times")}>{times.toReversed().map((at) => timeIn(locale, at))}</Times>
					) : null}
				</div>
			) : null}
		</li>
	);
}

const titlesOf = (news: readonly News[]) => news.map(({ title }) => title).join(" · ");

/** One piece of news: others' words, drawn as plain text and never as Markdown. */
export function Piece({ news: { title, text, url, asks } }: { readonly news: News }) {
	const { t } = useMessages(messages);
	return (
		<article className={styles.piece}>
			<p className={styles.title}>
				{url === "" ? (
					title
				) : (
					<a href={url} rel="noopener noreferrer" target="_blank" title={url}>
						{title}
						<Out />
					</a>
				)}
				{asks ? <span className={styles.asks}>{t("namesYou")}</span> : null}
			</p>
			{text === "" ? null : <blockquote className={styles.text}>{text}</blockquote>}
		</article>
	);
}

const Times = ({ label, children }: { readonly label: string; readonly children: readonly ReactNode[] }) => (
	<div className={styles.times}>
		<span>{label}</span>
		<ul>
			{children.map((time, at) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: two looks may fall into one minute.
				<li key={at}>{time}</li>
			))}
		</ul>
	</div>
);
