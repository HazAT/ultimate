// @ultimate's own page in a project: its session, and the project memory to read, by kind, each memory a line that opens
// to the whole of it.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Collapsible, IconButton } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import {
	ConfirmPopover,
	DeleteIcon,
	ErrorLine,
	NeurologyIcon,
	RowNote,
	SearchField,
	type ThingSettingsProps,
	type ThingViewProps,
	useAction,
	useMessages,
	useWatch,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { TitledPage } from "@earendil-works/pi-roam/v1/web/things";
import { TranscriptEntryLink } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { unmarked } from "../shared/first-words.ts";
import { Broken, Guard } from "../shared/guard.tsx";
import { Intro, Page, Strip } from "../shared/settings-look.tsx";
import type { GlobalKind, Memory, MemoryLine, MemorySource, StandingKind } from "./contract.ts";
import styles from "./memory-view.module.css";
import { messages } from "./messages.ts";
import { type SESSION, StandingState } from "./standing.tsx";

const INFO = ["info"] as const;
const KINDS = ["taste", "decision", "fact", "lesson", "archive"] as const;

type Props = ThingViewProps<typeof StandingKind, typeof SESSION>;

export function StandingView({ held }: Props) {
	return (
		<Guard fallback={<Broken words={messages.message("broken")} />} what="@ultimate's page">
			<Shown held={held} />
		</Guard>
	);
}

export function GlobalView({ held }: ThingViewProps<typeof GlobalKind, typeof SESSION>) {
	return (
		<Guard fallback={<Broken words={messages.message("broken")} />} what="the global Ultimate's page">
			{/* The same shape under another name. */}
			<Shown held={held as unknown as Props["held"]} isGlobal />
		</Guard>
	);
}

function Shown({ held, isGlobal = false }: Pick<Props, "held"> & { readonly isGlobal?: boolean }) {
	const { t } = useMessages(messages);
	const index = useWatch(held.can.memory?.index);
	return (
		<TitledPage
			Icon={NeurologyIcon}
			subtitle={t(isGlobal ? "globalMemoryLine" : "memoryLine")}
			title={t(isGlobal ? "globalMemory" : "memory")}
		>
			<div className={styles.view} data-ultimate-standing="">
				<StandingState held={held} isGlobal={isGlobal} />
			</div>
			<Memories can={held.can} index={index} isGlobal={isGlobal} />
		</TitledPage>
	);
}

/** The memory on its Settings page, where Pi Roam has the head: who reads it, then the memories. */
export function StandingSettings({ held }: ThingSettingsProps<typeof StandingKind, readonly []>) {
	return <Settings can={held.can} />;
}

export function GlobalSettings({ held }: ThingSettingsProps<typeof GlobalKind, readonly []>) {
	return <Settings can={held.can as unknown as Can} isGlobal />;
}

type Can = Props["held"]["can"];

function Settings({ can, isGlobal = false }: { readonly can: Can; readonly isGlobal?: boolean }) {
	const { t } = useMessages(messages);
	const index = useWatch(can.memory?.index);
	return (
		<Guard fallback={<Broken words={messages.message("broken")} />} what="the memory's settings">
			<Page>
				<Strip
					count={index ? t("memories", index.length) : undefined}
					line={t(isGlobal ? "globalStripLine" : "memoryStripLine")}
					own={!isGlobal}
					title={t(isGlobal ? "globalStrip" : "memoryStrip")}
				/>
				<Intro
					label={t("howItApplies")}
					line={t(isGlobal ? "globalIntro" : "memoryIntro")}
					notes={
						isGlobal ? [t("globalTaste"), t("globalRole"), t("forgetNote")] : [t("memoryRole"), t("forgetNote")]
					}
				/>
				<Memories can={can} index={index} isGlobal={isGlobal} />
			</Page>
		</Guard>
	);
}

function Memories({
	can: { memory, edit },
	index,
	isGlobal,
}: {
	readonly can: Can;
	readonly index: readonly MemoryLine[] | null | undefined;
	readonly isGlobal: boolean;
}) {
	const { t } = useMessages(messages);
	return memory === undefined || index === null ? (
		<RowNote data={{ "data-ultimate-memory": "refused" }}>{t(isGlobal ? "globalRole" : "memoryRole")}</RowNote>
	) : index === undefined ? null : index.length === 0 ? (
		<RowNote>{t(isGlobal ? "globalEmpty" : "empty")}</RowNote>
	) : (
		<MemoryIndex
			forget={edit && (async (slug, ctx) => void (await edit.forget({ slug }, ctx)))}
			index={index}
			of={memory}
			read={(slugs, ctx) => memory.readMemories({ slugs }, ctx)}
		/>
	);
}

type Reading = {
	/** The held thing whose memories these are. */
	readonly of: NonNullable<Parameters<typeof useAction>[0]>;
	readonly read: (slugs: string[], ctx: Context) => Promise<readonly Memory[]>;
	/** Left out for who may not. */
	readonly forget: ((slug: string, ctx: Context) => Promise<void>) | undefined;
	/** What forgetting one means; left out: what it means for the project's memory. */
	readonly forgetLine?: string;
};

/** The memories of `index` by kind, to filter, read and forget. */
export function MemoryIndex({ index, ...can }: Reading & { readonly index: readonly MemoryLine[] }) {
	const { t } = useMessages(messages);
	const [filter, setFilter] = useState("");
	const words = filter.trim().toLowerCase();
	const found = index
		.map((each) => ({ ...each, line: unmarked(each.line) }))
		.filter(({ slug, line }) => slug.includes(words) || line.toLowerCase().includes(words))
		.toSorted((a, b) => b.updated - a.updated);
	return (
		<div className={`${styles.view} ${styles.index}`} data-ultimate-memory="index">
			<SearchField
				autoFocus={false}
				clearLabel={t("clear")}
				onChange={setFilter}
				placeholder={t("filter")}
				value={filter}
			/>
			{found.length === 0 ? <p className={styles.quiet}>{t("nothingFound", filter.trim())}</p> : null}
			{KINDS.map((kind) => {
				const lines = found.filter((each) => each.kind === kind);
				return lines.length === 0 ? null : (
					<section key={kind}>
						<h3 className={styles.kind} data-kind={kind}>
							{t(kind)}
							<span className={styles.count}>{lines.length}</span>
						</h3>
						<ul className={styles.list}>
							{lines.map((line) => (
								<Line key={line.slug} line={line} {...can} />
							))}
						</ul>
					</section>
				);
			})}
		</div>
	);
}

function Line({ line, of, read, forget, forgetLine }: Reading & { readonly line: MemoryLine }) {
	const { slug } = line;
	const [open, setOpen] = useState(false);
	return (
		<li className={styles.line} data-ultimate-memory-line={slug}>
			<Collapsible.Root onOpenChange={setOpen} open={open}>
				<div className={styles.row}>
					<Collapsible.Trigger className={styles.trigger}>
						<span className={styles.meta}>
							<span className={styles.slug}>{slug}</span>
							<TimeAgo at={line.updated} />
						</span>
						<span className={open ? styles.words : `${styles.words} ${styles.clamped}`}>{line.line}</span>
					</Collapsible.Trigger>
					{forget === undefined ? null : <Forget forget={forget} line={forgetLine} slug={slug} />}
				</div>
				<Collapsible.Panel>
					{open ? <Whole key={line.updated} of={of} read={read} slug={slug} /> : null}
				</Collapsible.Panel>
			</Collapsible.Root>
		</li>
	);
}

/** Asked first: it is gone for everyone, and nothing brings it back. */
function Forget(props: {
	readonly forget: NonNullable<Reading["forget"]>;
	readonly line: string | undefined;
	readonly slug: string;
}) {
	const { forget, line, slug } = props;
	const { t } = useMessages(messages);
	return (
		<ConfirmPopover
			act={t("forget")}
			onConfirm={(ctx) => forget(slug, ctx)}
			text={line ?? t("forgetLine")}
			title={t("forgetTitle", slug)}
			trigger={
				<IconButton
					aria-label={`${t("forget")}: ${slug}`}
					className={styles.forget}
					data-ultimate-forget={slug}
					density="compact"
					hierarchy="tertiary"
				>
					<DeleteIcon />
				</IconButton>
			}
		/>
	);
}

function Whole({ slug, of, read: reads }: Pick<Reading, "of" | "read"> & { readonly slug: string }) {
	const { t } = useMessages(messages);
	const { overlap, error } = useAction(of);
	/** `null`: gone meanwhile. */
	const [read, setRead] = useState<Memory | null>();
	const asked = useRef(reads);
	asked.current = reads;
	useEffect(() => {
		let shown = true;
		void overlap((ctx) => asked.current([slug], ctx)).then((answer) => {
			if (shown && answer.kind === "done") setRead(answer.value[0] ?? null);
		});
		return () => {
			shown = false;
		};
	}, [slug, overlap]);
	if (error !== undefined) return <ErrorLine text={error} />;
	if (!read) return <p className={`${styles.body} ${styles.quiet}`}>{t(read === null ? "gone" : "loading")}</p>;
	return (
		<div className={styles.body} data-ultimate-memory-body={slug}>
			<Markdown text={read.body} />
			{read.source === undefined ? null : <Source source={read.source} />}
		</div>
	);
}

/** Where it was learned: the entry in that session's transcript, for a reader who may open it. */
function Source({ source: { session, entry } }: { readonly source: MemorySource }) {
	const { t } = useMessages(messages);
	const learned = useWorkspace(session, INFO);
	if (learned.kind === "loading") return null;
	if (learned.kind !== "ready" || !learned.held.data.info.present)
		return <p className={styles.source}>{t("learnedElsewhere")}</p>;
	const at = entry as ComponentProps<typeof TranscriptEntryLink>["entry"];
	return (
		<p className={styles.source}>
			{t("learnedIn")}{" "}
			<TranscriptEntryLink conversation={ROOT_MAIN} entry={at} session={session}>
				{(href) => (
					<a data-ultimate-memory-source={session} href={href}>
						{learned.held.data.info.name} /{entry}
					</a>
				)}
			</TranscriptEntryLink>
		</p>
	);
}
