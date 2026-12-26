// An automation's card in the Inbox: what it found, as others wrote it, or what is wrong with it, and the keys for that.
import { Button, ButtonLink, Notice, TextArea } from "@earendil-works/elanor-react";
import { str } from "@earendil-works/pi-roam/v1";
import { plugin, type RequestFormProps, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useState } from "react";
import { EventCode } from "../shared/event-card.tsx";
import { unmarked } from "../shared/first-words.ts";
import { Out } from "../shared/icons.tsx";
import { Unsent } from "../shared/unsent.tsx";
import { messages } from "./messages.ts";
import { type Reply, type Report, WORDS_MAX, waits } from "./report.ts";
import styles from "./report-card.module.css";
import { Piece, timeIn, titlesOf } from "./runs-list.tsx";

/** What the reader wants less of, not sent yet, by its card. */
const Words = plugin("ultimate.automations").pageSlot("less", {
	initial: "",
	stored: { version: 1, schema: str(), evict: "last" },
});

/** Its line in the Inbox. A blue dot says that it is only to read, as everywhere. */
export function ReportTitle({ input }: { readonly input: Report }) {
	const { t } = useMessages(messages);
	const { kind, line, judged, news } = input;
	const name = unmarked(input.name);
	const words = {
		news: () => t("cardNews", name, judged && line !== "" ? line : titlesOf(news)),
		over: () => t("cardOver", name),
		failed: () => t("cardFailed", name),
		signedOut: () => t("cardSignedOut", name),
		needed: () => t("cardNeeded", name),
	}[kind]();
	return (
		<span data-automations-report={kind}>
			{waits(kind) ? null : <span aria-label={t("toRead")} className={styles.dot} role="img" />}
			{words}
		</span>
	);
}

export function ReportForm(props: RequestFormProps<Report, Reply>) {
	const { request, input, canAnswer, pending, failed, status, mine, answer } = props;
	const { t } = useMessages(messages);
	const [words, setWords] = usePageSlot(Words, request);
	const [writes, setWrites] = useState(words !== "");
	const answered = mine !== undefined;
	useEffect(() => {
		if (answered) setWords("");
	}, [answered, setWords]);
	const { kind, news } = input;
	const [only] = news;
	const url = news.length === 1 ? only!.url : "";
	/** `act` as a key; the last one is what most people want. */
	const key = (act: Reply["act"], hierarchy: "primary" | "secondary" | "tertiary", hint?: string) => (
		<Button
			data-automations-act={act}
			disabled={pending}
			hierarchy={hierarchy}
			onClick={() => void answer({ act })}
			title={hint}
		>
			{t(act)}
		</Button>
	);
	const keys: Record<Report["kind"], () => ReactNode> = {
		news: () => (
			<>
				<Button data-automations-act="less" disabled={pending} hierarchy="tertiary" onClick={() => setWrites(true)}>
					{t("less")}
				</Button>
				{key("hand", "secondary", t("handHint"))}
				{key("seen", url === "" ? "primary" : "secondary")}
				{url === "" ? null : (
					<ButtonLink data-automations-open="" href={url} rel="noopener noreferrer" target="_blank" title={url}>
						{t("openAt", new URL(url).host)}
						<Out />
					</ButtonLink>
				)}
			</>
		),
		over: () => key("seen", "primary"),
		failed: () => (
			<>
				{key("seen", "secondary")}
				{key("repair", "primary", t("repairHint"))}
			</>
		),
		signedOut: () => (
			<>
				{key("seen", "secondary")}
				{key("repair", "primary", t("repairHint"))}
			</>
		),
		needed: () => (
			<>
				{key("end", "secondary")}
				{key("keep", "primary")}
			</>
		),
	};
	return (
		<div className={styles.card} data-automations-card={kind}>
			<Says input={input} />
			{failed ? (
				<Notice.Root live={false} semantic="negative">
					<Notice.Icon />
					<Notice.Title role="alert">{t("notSent")}</Notice.Title>
				</Notice.Root>
			) : null}
			{canAnswer ? (
				kind === "news" && writes ? (
					<>
						<TextArea
							aria-label={t("lessWhat")}
							autoFocus
							data-automations-words=""
							disabled={pending}
							maxLength={WORDS_MAX}
							onValueChange={setWords}
							placeholder={t("lessWhat")}
							rows={3}
							value={words}
						/>
						<div className={styles.keys}>
							<Button disabled={pending} hierarchy="tertiary" onClick={() => setWrites(false)}>
								{t("cancel")}
							</Button>
							<Button
								data-automations-send=""
								disabled={pending || words.trim() === ""}
								onClick={() => void answer({ act: "less", words: words.trim() })}
							>
								{t("lessSend")}
							</Button>
						</div>
					</>
				) : (
					<div className={styles.keys}>{keys[kind]()}</div>
				)
			) : status === "open" || answered || words.trim() === "" ? null : (
				<Unsent
					labels={{
						title: t("unsent"),
						copy: t("copyWords"),
						copied: t("copiedWords"),
						discard: t("discardWords"),
					}}
					onDiscard={() => setWords("")}
					words={words}
				/>
			)}
		</div>
	);
}

/** What it is about, below the line that names it. */
function Says({ input }: { readonly input: Report }) {
	const { t, locale } = useMessages(messages);
	const { kind, line, judged, news, more, over, count, rule, pausesAt } = input;
	if (kind === "needed")
		return (
			<>
				<p>{t("neededLine", count, rule)}</p>
				{pausesAt === null ? null : <p className={styles.quiet}>{t("pausesLine", timeIn(locale, pausesAt))}</p>}
			</>
		);
	if (kind === "failed" || kind === "signedOut")
		return (
			<>
				<p>{kind === "failed" ? t("failedLine", count) : t("signedOutLine")}</p>
				<EventCode>{line}</EventCode>
			</>
		);
	return (
		<>
			{news.map((one, at) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: a card's news never changes.
				<Piece isLink={news.length > 1} isNamed={news.length > 1 || judged} key={at} news={one} />
			))}
			{more === 0 ? null : <p className={styles.quiet}>{t("moreNews", more)}</p>}
			{judged || line === "" ? null : <p className={styles.quiet}>{t("notJudged", line)}</p>}
			{over === "" ? null : <p>{t("isOver", over)}</p>}
		</>
	);
}
