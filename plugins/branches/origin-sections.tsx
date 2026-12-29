// Where a branch comes from, as two rows of its handoff card: who (what the run that started it answered, as the server
// read it) and why (its starter's words). A branch from before either knows it shows no row for it.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { Fragment, type ReactNode } from "react";
import { firstWords } from "../shared/first-words.ts";
import { lucide } from "../shared/icons.tsx";
import { Section } from "../shared/section-card.tsx";
import type { Branch, WhoInput } from "./contract.ts";
import styles from "./handoff-card.css.ts";
import { messages } from "./messages.ts";
import { Starter } from "./starter.tsx";

// Lucide's "user" and "lightbulb".
const WhoIcon = lucide("M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0");
const WhyIcon = lucide(
	"M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6m-5 4h4",
);

type Props = { readonly branch: Branch; readonly session: SessionId };

export function OriginSections({ branch, session }: Props) {
	return (
		<>
			<Who branch={branch} session={session} />
			<Why branch={branch} session={session} />
		</>
	);
}

function Who({ branch: { who }, session }: Props) {
	const { t } = useMessages(messages);
	if (who === null) return null;
	// The same input twice, as two messages of one person, is named once in the row.
	const keyOf = ({ kind, person, session: from, what }: WhoInput) => [kind, person, from, what].join(" ");
	const once = [...new Map(who.map((input) => [keyOf(input), input])).values()];
	return (
		<Section
			detail={
				<>
					{"· "}
					{once.length === 0
						? t("whoOwn")
						: once.map((input, at) => (
								<Fragment key={keyOf(input)}>
									{at === 0 ? null : ", "}
									<Said input={input} session={session} />
								</Fragment>
							))}
				</>
			}
			end={once.length > 1 ? once.length : undefined}
			Icon={WhoIcon}
			label={t("who")}
		>
			<div className={styles.lines}>
				{who.map((input) => (
					<div data-ultimate-who="" key={`${keyOf(input)} ${input.at}`}>
						<Said input={input} session={session} /> · {t("when", input.at)}
					</div>
				))}
				{who.length === 0 ? <div>{t("whoOwn")}</div> : null}
				<div className={styles.quiet}>{t("whoRead")}</div>
			</div>
		</Section>
	);
}

/** One input in words; a session by its name where the reader may open it. */
function Said({ input, session }: { readonly input: WhoInput; readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const { kind, name, what } = input;
	const from = <Starter session={session} startedBy={input.session as SessionId} />;
	const words: Record<WhoInput["kind"], ReactNode> = {
		typed: what === "chat" ? `${t("whoTyped", name)}, ${t("whoChat")}` : t("whoTyped", name),
		answer: t("whoAnswer", name),
		passed: (
			<>
				{t("whoPassed", name)} {input.session === "" ? t("anotherChat") : from}
			</>
		),
		other: t("whoOther", name),
		automation: t("whoAutomation", what, name),
		agent: (
			<>
				{t("whoAgent")} {from}
			</>
		),
		branch: (
			<>
				{t("whoBranchBefore", what)} {from} {t("whoBranchAfter", what)}
			</>
		),
		brief: t("whoBrief"),
		report: t("whoReport", what),
	};
	return <span className={styles.said}>{words[kind]}</span>;
}

function Why({ branch: { why, startedBy }, session }: Props) {
	const { t } = useMessages(messages);
	if (why === "") return null;
	return (
		<Section detail={`· ${firstWords(why)}`} Icon={WhyIcon} label={t("why")}>
			<div className={styles.lines}>
				<div className={styles.brief}>
					<Markdown text={why} />
				</div>
				<div className={styles.quiet}>
					{t("whyBy")} <Starter session={session} startedBy={startedBy} />
				</div>
			</div>
		</Section>
	);
}
