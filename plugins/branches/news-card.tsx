// What the plugin tells a session, as a card in its transcript.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useLinks, useLocate, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, createContext, type ReactNode, useContext } from "react";
import { EventCard, eventLink, type Tone } from "../shared/event-card.tsx";
import { firstWords, unmarked } from "../shared/first-words.ts";
import { guarded, saying } from "../shared/guard.tsx";
import { Archive, Hourglass, Mail, Note, Out, Play } from "../shared/icons.tsx";
import { HandoffCard } from "./handoff-card.tsx";
import { Label } from "./label.tsx";
import { messages } from "./messages.ts";
import type { BranchNews } from "./news.ts";
import styles from "./news-card.module.css";
import { useBranchOf } from "./use-branch.ts";

export const NewsCard = guarded("a branch's card", Body, saying(messages.message("broken")));

function Body(props: EntryRendererProps<BranchNews>) {
	const { data } = props.entry;
	return data.kind === "task" ? (
		<HandoffCard {...props} task={data.text} />
	) : (
		<Here value={props.session}>
			<Card news={data} />
		</Here>
	);
}

/** The session whose transcript a card stands in. */
const Here = createContext("" as SessionId);

function Card({ news }: { readonly news: Exclude<BranchNews, { readonly kind: "task" }> }) {
	const { t } = useMessages(messages);
	switch (news.kind) {
		case "landed": {
			const { title, session, target, sha, divergence, unpushed } = news;
			const diverged = !/^none\.?$/i.test(divergence.trim());
			return (
				<Shell
					meta={sha.slice(0, 7)}
					lead={unpushed && `${t("notPushed")}: ${unpushed}`}
					session={session}
					state={t("landedOn", target)}
					title={title}
					tone={unpushed ? "warning" : "positive"}
				>
					{diverged ? <Fact label={t("diverged")} text={divergence} /> : null}
				</Shell>
			);
		}
		case "concluded":
			return (
				<Shell
					Icon={Archive}
					full={<Words text={news.note} />}
					lead={news.note}
					meta={t("noLanding")}
					session={news.session}
					state={t("concluded")}
					title={news.title}
					tone="neutral"
				/>
			);
		case "stopped":
			return (
				<Shell
					lead={t("stopReason", news.reason)}
					session={news.session}
					state={t("stopped")}
					title={news.title}
					tone="negative"
				/>
			);
		case "waited":
			return (
				<Shell
					Icon={Hourglass}
					lead={news.what}
					session={news.session}
					state={t("waited")}
					title={news.title}
					tone="link"
				/>
			);
		case "again":
			return <Shell Icon={Play} state={t("again", news.by || t("anOwner"))} tone="link" />;
		case "note":
			return (
				<Shell
					Icon={Note}
					full={<Words text={news.text} />}
					lead={news.text}
					session={news.session}
					name={news.title === "" ? t("privateBranch") : undefined}
					state={t("note")}
					title={news.title}
					tone="neutral"
				/>
			);
		case "kept":
			return (
				<Shell lead={news.reason} session={news.session} state={t("isKept")} title={news.title} tone="warning">
					{news.unlanded ? <p className={styles.quiet}>{t("unlanded")}</p> : null}
				</Shell>
			);
		case "not-landed":
			return <Shell lead={news.reason} output={news.output} state={t("notLanded", news.target)} tone="negative" />;
		case "not-started":
			return (
				<Shell lead={news.reason} output={news.output} state={t("notStarted")} title={news.title} tone="negative" />
			);
		case "background":
			return (
				<Shell
					lead={news.text}
					state={t(news.failed ? "backgroundFailedNews" : "backgroundNews")}
					tone={news.failed ? "negative" : "neutral"}
				/>
			);
		default:
			return <Shell Icon={Mail} lead={news.text} state={t("message")} tone="link" />;
	}
}

function Shell(props: {
	readonly tone: Tone;
	/** Left out: the tone's own. */
	readonly Icon?: ComponentType;
	/** What happened, in the tone's colour. */
	readonly state: string;
	/** The branch's, where the card isn't in its own session. */
	readonly title?: string;
	/** In place of its label, for one that is not to be named. */
	readonly name?: string | undefined;
	readonly session?: string;
	readonly meta?: string;
	/** Why, or what became of it: the folded line shows its start. */
	readonly lead?: string;
	/** The same unfolded, where it is Markdown: folded, its first plain words stand there. */
	readonly full?: ReactNode;
	/** The end of what a command said. */
	readonly output?: string;
	readonly children?: ReactNode;
}) {
	const { t } = useMessages(messages);
	const { tone, Icon, state, title, name, session, meta, lead = "", full, output = "", children } = props;
	const found = useBranchOf(useContext(Here), session);
	const branch = found === "loading" ? undefined : found;
	return (
		<EventCard
			action={session ? <BranchLink session={session as SessionId} /> : null}
			data={{ "data-ultimate-news": "" }}
			lead={{
				text: capital(lead),
				...(full === undefined ? {} : { line: capital(firstWords(lead, title)), full }),
			}}
			label={branch?.topic ? <Label {...branch} /> : name}
			meta={meta}
			output={{ label: t("output"), text: output }}
			state={state}
			title={title && unmarked(title)}
			tone={tone}
			{...(Icon === undefined ? {} : { Icon })}
		>
			{children}
		</EventCard>
	);
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** The way to a branch's session, for a reader who may open it: it may be Private, archived or gone. */
export function BranchLink({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const target = { kind: "workspace", workspace: session } as const;
	if (useLocate(target).kind !== "ready") return null;
	return (
		<a
			aria-label={t("openBranch")}
			className={eventLink}
			title={t("openBranch")}
			data-ultimate-branch-link={session}
			href={links.href(target)}
		>
			<Out />
			<span>{t("openBranch")}</span>
		</a>
	);
}

function Fact({ label, text }: { readonly label: string; readonly text: string }) {
	return (
		<div className={styles.fact}>
			<span className={styles.label}>{label}</span>
			<Words text={text} />
		</div>
	);
}

const Words = ({ text }: { readonly text: string }) => (
	<div className={styles.words}>
		<Markdown text={text} />
	</div>
);
