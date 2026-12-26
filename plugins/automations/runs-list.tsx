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

/** The hour alone today, else with the day, and the year where that is another; `to`: the span up to there. */
export function timeIn(locale: string | undefined, at: EpochMs, to = at): string {
	const now = new Date();
	const isToday = new Date(at).toDateString() === now.toDateString();
	const form = new Intl.DateTimeFormat(locale, {
		...(isToday ? {} : { month: "short", day: "numeric" }),
		...(new Date(at).getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
		hour: "numeric",
		minute: "2-digit",
	});
	return at === to ? form.format(at) : form.formatRange(at, to);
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
	const { outcome, line, news, more, times, sentAt, inbox, over } = run;
	const Sign = SIGNS[outcome];
	const when = timeIn(locale, times[0]!, times.at(-1)!);
	const isQuiet = outcome === "nothing";
	const facts = [
		when,
		...(isQuiet || times.length > 1 ? [t("checks", times.length)] : []),
		...(inbox ? [t("inInbox")] : []),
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
					{over === "" ? null : <p className={styles.quiet}>{t("isOver", over)}</p>}
					{times.length > 1 || isQuiet ? (
						<Times label={t("times")}>{times.toReversed().map((at) => timeIn(locale, at))}</Times>
					) : null}
				</div>
			) : null}
		</li>
	);
}

export const titlesOf = (news: readonly News[]) => news.map(({ title }) => title).join(" · ");

/** One piece of news: others' words, drawn as plain text and never as Markdown. */
export function Piece({
	news: { title, text, url, asks },
	isLink = true,
	isNamed = true,
}: {
	readonly news: News;
	/** Its title leads to its page; not where a key beside it does. */
	readonly isLink?: boolean;
	/** Its title stands in it; not where it is the heading already. */
	readonly isNamed?: boolean;
}) {
	const { t } = useMessages(messages);
	return (
		<article className={styles.piece}>
			<p className={styles.title}>
				{!isNamed ? null : url === "" || !isLink ? (
					<span>{title}</span>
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
