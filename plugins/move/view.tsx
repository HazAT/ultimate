// The archive on the page: its conversations, a search over what was said, and one conversation to read.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Collapsible } from "@earendil-works/elanor-react";
import {
	ArrowBackIcon,
	ChevronRightIcon,
	ErrorLine,
	type Held,
	SearchField,
	type ThingViewProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useDeferredValue, useEffect, useRef, useState } from "react";
import { Broken, Guard } from "../shared/guard.tsx";
import type { ArchiveKind, Conversation, Entry, Found, Hit } from "./contract.ts";
import { messages } from "./messages.ts";
import type { Spot } from "./route.ts";
import styles from "./view.module.css";

export const READ = ["about"] as const;
type Reads = NonNullable<Held<typeof ArchiveKind.contract, typeof READ>["can"]["open"]>;
type Go = (spot: Spot) => void;

const PAGE = 120;
const HITS = 30;

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

type Props = ThingViewProps<typeof ArchiveKind, typeof READ, Spot>;

export function ArchivePage(props: Props) {
	return (
		<Guard fallback={<Broken words={messages.message("broken")} />} what="the archive">
			<Page {...props} />
		</Guard>
	);
}

function Page({ held, route }: Props) {
	const { t } = useMessages(messages);
	const { about } = held.data;
	const reads = held.can.open;
	const list = useAnswer(reads, (ctx, from) => from.conversations({}, ctx), about?.taken);
	const [query, setQuery] = useState("");
	const [steps, setSteps] = useState(false);
	if (reads === undefined || about === null)
		return <p className={`${styles.view} ${styles.quiet}`}>{t(reads === undefined ? "atProject" : "empty")}</p>;
	const { conversation, entry } = route.value;
	const shown = list.value?.find((each) => each.conversation === conversation);
	return (
		<div className={styles.view} data-ultimate-archive="">
			{conversation !== undefined ? (
				<Reader
					at={entry}
					conversation={conversation}
					key={`${conversation}/${entry}`}
					onBack={() => route.go({})}
					reads={reads}
					row={shown}
				/>
			) : (
				<>
					<p className={styles.quiet}>
						{t("about", about.conversations, about.from, day(about.first), day(about.last))}
					</p>
					<div className={styles.search}>
						<SearchField
							autoFocus={false}
							clearLabel={t("clear")}
							onChange={setQuery}
							placeholder={t("search")}
							value={query}
						/>
						<label className={styles.steps}>
							<input checked={steps} onChange={(event) => setSteps(event.target.checked)} type="checkbox" />
							{t("steps")}
						</label>
					</div>
					{query.trim() === "" ? (
						<>
							{list.error === undefined ? null : <ErrorLine text={list.error} />}
							<List go={route.go} rows={list.value ?? []} />
						</>
					) : (
						<Results go={route.go} query={query.trim()} reads={reads} steps={steps} />
					)}
				</>
			)}
		</div>
	);
}

/** What `ask` answers, asked again when `key` changes; the last answer stays meanwhile. */
function useAnswer<T>(
	reads: Reads | undefined,
	ask: (ctx: Parameters<Parameters<ReturnType<typeof useAction>["overlap"]>[0]>[0], reads: Reads) => Promise<T>,
	key: unknown,
) {
	const { overlap, error } = useAction(reads);
	const [value, setValue] = useState<T>();
	const latest = useRef(ask);
	latest.current = ask;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` says when to ask again.
	useEffect(() => {
		if (reads === undefined) return;
		let wanted = true;
		void overlap((ctx) => latest.current(ctx, reads)).then((answer) => {
			if (wanted && answer.kind === "done") setValue(answer.value as T);
		});
		return () => {
			wanted = false;
		};
	}, [reads, overlap, key]);
	return { value, error };
}

function List({ rows, go }: { readonly rows: readonly Conversation[]; readonly go: Go }) {
	const { t } = useMessages(messages);
	return (
		<ul className={styles.list}>
			{rows.map(({ conversation, title, label, start, last, said }) => (
				<li key={conversation}>
					<button className={styles.row} onClick={() => go({ conversation })} type="button">
						<span className={styles.title}>{title}</span>
						<span className={styles.meta}>
							<span>{label}</span>
							<span>{t("said", said)}</span>
							<span>{day(start) === day(last) ? day(last) : `${day(start)} – ${day(last)}`}</span>
						</span>
					</button>
				</li>
			))}
		</ul>
	);
}

function Results({
	reads,
	query,
	steps,
	go,
}: {
	readonly reads: Reads;
	readonly query: string;
	readonly steps: boolean;
	readonly go: Go;
}) {
	const { t } = useMessages(messages);
	const asked = useDeferredValue(query);
	const { value: found, error } = useAnswer<Found>(
		reads,
		(ctx, from) => from.search({ query: asked, steps, limit: HITS }, ctx),
		`${steps} ${asked}`,
	);
	if (error !== undefined) return <ErrorLine text={error} />;
	if (found === undefined) return <p className={styles.quiet}>{t("searching")}</p>;
	const { hits, loose, more } = found;
	return (
		<div data-ultimate-archive-results={hits.length}>
			<output className={styles.quiet}>
				{hits.length === 0 ? t("none") : loose ? t("loose") : more ? t("more") : t("found", hits.length)}
			</output>
			<ul className={styles.list}>
				{hits.map((hit) => (
					<li key={`${hit.entry}/${hit.snippet}`}>
						<button
							className={styles.row}
							onClick={() => go({ conversation: hit.conversation, entry: hit.entry })}
							type="button"
						>
							<span className={styles.meta}>
								<Who hit={hit} />
								<span className={styles.where}>{hit.title}</span>
								<span>{`${day(hit.at)}, ${time(hit.at)}`}</span>
							</span>
							<span className={styles.snippet}>{marked(hit.snippet)}</span>
						</button>
					</li>
				))}
			</ul>
		</div>
	);
}

function Who({ hit: { kind, what } }: { readonly hit: Hit }) {
	const { t } = useMessages(messages);
	return <span className={styles.who}>{speaker(kind, what, t)}</span>;
}

/** Who said it: a person or a tool by name, an agent or the app by what it is. */
function speaker(kind: Entry["kind"], what: string, t: (key: "agent" | "note" | "document") => string): string {
	if (kind === "agent" || kind === "note" || kind === "document") return what || t(kind);
	return what;
}

/** A snippet with its matches marked, without Markdown's own signs. */
function marked(snippet: string): ReactNode[] {
	return snippet
		.replace(/\*\*|`|^#+ /gm, "")
		.replace(/\s+/g, " ")
		.split(/(⟦[^⟧]*⟧)/)
		.map((piece, at) =>
			// biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text never move.
			piece.startsWith("⟦") ? <mark key={at}>{piece.slice(1, -1)}</mark> : piece,
		);
}

type Shown = { readonly entries: readonly Entry[]; readonly earlier: boolean; readonly later: boolean };

function Reader({
	reads,
	conversation,
	at,
	row,
	onBack,
}: {
	readonly reads: Reads;
	readonly conversation: number;
	readonly at: number | undefined;
	readonly row: Conversation | undefined;
	readonly onBack: () => void;
}) {
	const { t } = useMessages(messages);
	const { overlap, error } = useAction(reads);
	const [shown, setShown] = useState<Shown>();
	const target = useRef<HTMLDivElement>(null);
	const isThere = shown !== undefined;
	useEffect(() => {
		let wanted = true;
		void overlap(async (ctx): Promise<Shown> => {
			// A conversation opens at its start; a match with some of what was before it.
			const first = await reads.read({ conversation, from: at ?? 0, limit: PAGE, steps: true }, ctx);
			if (at === undefined) return { entries: first.entries, earlier: false, later: first.more };
			const before = await reads.read({ conversation, before: at, limit: PAGE / 4, steps: true }, ctx);
			return { entries: [...before.entries, ...first.entries], earlier: before.more, later: first.more };
		}).then((answer) => {
			if (wanted && answer.kind === "done") setShown(answer.value);
		});
		return () => {
			wanted = false;
		};
	}, [overlap, reads, conversation, at]);
	useEffect(() => {
		if (isThere) target.current?.scrollIntoView({ block: "center" });
	}, [isThere]);
	const more = (way: "earlier" | "later") =>
		void overlap(async (ctx) => {
			const entries = shown?.entries ?? [];
			const edge = way === "earlier" ? { before: entries[0]!.entry } : { from: entries.at(-1)!.entry + 1 };
			return reads.read({ conversation, ...edge, limit: PAGE, steps: true }, ctx);
		}).then((answer) => {
			if (answer.kind !== "done") return;
			const { entries, more } = answer.value;
			setShown((now) =>
				now === undefined
					? now
					: way === "earlier"
						? { ...now, entries: [...entries, ...now.entries], earlier: more }
						: { ...now, entries: [...now.entries, ...entries], later: more },
			);
		});
	return (
		<>
			<div className={styles.head}>
				<Button density="compact" hierarchy="tertiary" onClick={onBack}>
					<ArrowBackIcon />
					{t("back")}
				</Button>
				<h2>{row?.title}</h2>
			</div>
			{error === undefined ? null : <ErrorLine text={error} />}
			{shown === undefined ? (
				<p className={styles.quiet}>{t("loading")}</p>
			) : (
				<div className={styles.talk}>
					{shown.earlier ? <More onClick={() => more("earlier")} words={t("earlier")} /> : null}
					{grouped(shown.entries).map((group) => {
						const [first] = group;
						const here = at !== undefined && group.some(({ entry }) => entry === at);
						return (
							<div
								className={styles.part}
								data-here={here || undefined}
								key={`${first!.entry}/${first!.part}`}
								ref={here ? target : undefined}
							>
								{first!.kind === "step" ? (
									<Steps open={here} reads={reads} steps={group} />
								) : (
									<Said entry={first!} reads={reads} />
								)}
							</div>
						);
					})}
					{shown.later ? <More onClick={() => more("later")} words={t("later")} /> : null}
				</div>
			)}
		</>
	);
}

const More = ({ onClick, words }: { readonly onClick: () => void; readonly words: string }) => (
	<div className={styles.more}>
		<Button density="compact" hierarchy="secondary" onClick={onClick}>
			{words}
		</Button>
	</div>
);

/** What was said, each alone; the steps between, together. */
function grouped(entries: readonly Entry[]): Entry[][] {
	const groups: Entry[][] = [];
	for (const entry of entries) {
		const last = groups.at(-1);
		if (entry.kind === "step" && last?.[0]?.kind === "step") last.push(entry);
		else groups.push([entry]);
	}
	return groups;
}

/** Longer words of somebody else than the person or the agent start folded. */
const LONG = 700;

/** A conversation's picture, asked for once it shows. */
function Picture({ reads, id }: { readonly reads: Reads; readonly id: string }) {
	const { value } = useAnswer(reads, (ctx, from) => from.picture({ id }, ctx), id);
	if (!value) return null;
	return <img alt="" className={styles.picture} src={`data:${value.type};base64,${value.data}`} />;
}

const Pictures = ({ reads, ids }: { readonly reads: Reads; readonly ids: readonly string[] }) =>
	ids.length === 0 ? null : (
		<div className={styles.pictures}>
			{ids.map((id) => (
				<Picture id={id} key={id} reads={reads} />
			))}
		</div>
	);

function Said({ entry: { kind, at, what, text, pictures }, reads }: { readonly entry: Entry; readonly reads: Reads }) {
	const { t } = useMessages(messages);
	const [whole, setWhole] = useState(text.length <= LONG || kind === "person" || kind === "agent");
	return (
		<div className={styles.said} data-kind={kind}>
			{kind === "agent" ? null : (
				<p className={styles.speaker}>
					{speaker(kind, what, t)}
					<time>{`${day(at)}, ${time(at)}`}</time>
				</p>
			)}
			<div className={whole ? undefined : styles.folded}>
				<Markdown text={text} />
			</div>
			{whole ? null : (
				<button className={styles.whole} onClick={() => setWhole(true)} type="button">
					{t("whole")}
				</button>
			)}
			<Pictures ids={pictures} reads={reads} />
			{kind === "agent" ? <time>{`${day(at)}, ${time(at)}`}</time> : null}
		</div>
	);
}

function Steps({
	steps,
	open: atStart,
	reads,
}: {
	readonly steps: readonly Entry[];
	readonly open: boolean;
	readonly reads: Reads;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(atStart);
	const tools = [...new Set(steps.map(({ what }) => what))].join(", ");
	return (
		<Collapsible.Root onOpenChange={setOpen} open={open}>
			<Collapsible.Trigger className={styles.worked} data-open={open || undefined}>
				<ChevronRightIcon />
				<span>{`${t("worked", steps.length)} · ${tools}`}</span>
			</Collapsible.Trigger>
			<Collapsible.Panel>
				{open
					? steps.map(({ entry, part, what, text, output, pictures }) => (
							<div className={styles.step} key={`${entry}/${part}`}>
								<span className={styles.who}>{what}</span>
								<pre>{text}</pre>
								{output === "" ? null : <pre className={styles.output}>{output}</pre>}
								<Pictures ids={pictures} reads={reads} />
							</div>
						))
					: null}
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}
