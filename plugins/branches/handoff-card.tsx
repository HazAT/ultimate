// A branch's task at the top of its session: where the session comes from, then what its agent started with. A size nobody
// knows is left out. Who sees which part is decided on the server: who started the branch by `sight.ts`, the prompt by `start-prompt.ts`, the memory by
// `ultimate.agent`.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import type { PluginName, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	type AssistantMessage,
	BuildIcon,
	CallSplitIcon,
	type ConversationView,
	DescriptionIcon,
	type EntryRecord,
	ErrorLine,
	NeurologyIcon,
	OpenInNewIcon,
	RestartAltIcon,
	type Target,
	useAction,
	useHeld,
	useLinks,
	useLocate,
	useMessages,
	useThing,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { usePluginInfo } from "@earendil-works/pi-roam/v1/web/kit";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type FreshData, StandingKind } from "../agent/contract.ts";
import { about, short, tokensIn } from "../shared/figures.ts";
import { splitHanded } from "../shared/handed.ts";
import { CapIcon, MailIcon } from "../shared/icons.tsx";
import { fillInPlace } from "../shared/in-place.ts";
import { type Prompt, shownSections } from "../shared/prompt.ts";
import { Section, SectionCard, SectionHead } from "../shared/section-card.tsx";
import { PROJECT_SKILL, useNoSkills } from "../shared/skills-here.ts";
import type { Branch } from "./contract.ts";
import styles from "./handoff-card.css.ts";
import { hueClass, TiledLabel } from "./label.tsx";
import { messages } from "./messages.ts";
import type { BranchNews } from "./news.ts";
import { OriginSections } from "./origin-sections.tsx";
import { type ScriptTools, StartPrompt } from "./start-prompt.ts";
import { Blank, Starter, useStanding } from "./starter.tsx";
import { useBranchOf } from "./use-branch.ts";

type Props = EntryRendererProps<BranchNews> & { readonly task: string };

export function HandoffCard({ task, committed, session, conversation }: Props) {
	const { t } = useMessages(messages);
	const own = useBranchOf(session, session);
	const branch = own === "loading" ? undefined : own;
	const at = committed?.model?.[0]?.timestamp;
	const { brief, files } = splitHanded(task);
	return (
		<div className={styles.handoff} data-ultimate-handoff="">
			{own === undefined ? null : (
				<ForkLine>{own === "loading" ? <Blank /> : <From branch={own} session={session} />}</ForkLine>
			)}
			<SectionCard className={styles.card}>
				<SectionHead>
					<span className={styles.sign}>
						<MailIcon />
					</span>
					<span className={styles.title}>{t("handoff")}</span>
					{branch === undefined ? null : (
						<span className={styles.by}>
							· {t("startedBy")} <Starter big session={session} startedBy={branch.startedBy} />
						</span>
					)}
					{/* On a phone the line above has the time alone. */}
					{at === undefined ? null : (
						<span className={branch === undefined ? undefined : styles.wide}>· {t("when", at)}</span>
					)}
					{branch === undefined || branch.startedBy === "" ? null : (
						<Way label={t("source")} target={{ kind: "workspace", workspace: branch.startedBy }} />
					)}
				</SectionHead>
				{branch === undefined ? null : <OriginSections branch={branch} session={session} />}
				<StartedWith after={committed?.id} conversation={conversation} session={session}>
					<Section
						detail={`· ${t("inFull")}`}
						end={<Tokens count={tokensIn(brief.length)} />}
						Icon={MailIcon}
						label={t("brief")}
					>
						<div className={styles.brief}>
							<Markdown text={brief} />
						</div>
					</Section>
					{files.map(({ path, text }) => (
						<Section
							detail={`· ${t("withBrief")}`}
							end={<Tokens count={tokensIn(text.length)} />}
							Icon={DescriptionIcon}
							key={path}
							label={path}
						>
							<div className={styles.brief} data-ultimate-handed={path}>
								<Markdown text={/\.md$/i.test(path) ? text : fenced(text)} />
							</div>
						</Section>
					))}
				</StartedWith>
			</SectionCard>
		</div>
	);
}

/**
 * Where @ultimate's own chat started afresh: drawn as the card a chat starts with, in @ultimate's purple, with the handoff
 * it wrote for itself, folded, in the place of a brief. Everything above it is out of its context.
 */
export function FreshCard({ entry, committed, session, conversation }: EntryRendererProps<FreshData>) {
	const { t } = useMessages(messages);
	const at = committed?.model?.[0]?.timestamp;
	const { handoff } = entry.data;
	return (
		// Framed as the handoff card wherever that is (`data-ultimate-handoff`).
		<div className={styles.handoff} data-ultimate-fresh="" data-ultimate-handoff="">
			<SectionCard className={styles.card}>
				<SectionHead>
					<span className={styles.sign}>
						<RestartAltIcon />
					</span>
					<span className={styles.title}>{t("fresh")}</span>
					<span className={styles.wide}>· {t("freshAbove")}</span>
					{at === undefined ? null : <span>· {t("when", at)}</span>}
				</SectionHead>
				<StartedWith after={committed?.id} conversation={conversation} handoff session={session}>
					<Section
						detail={`· ${t("freshOwn")}`}
						end={<Tokens count={tokensIn(handoff.length)} />}
						Icon={MailIcon}
						label={t("handoff")}
					>
						<div className={styles.brief}>
							<Markdown text={handoff} />
						</div>
					</Section>
				</StartedWith>
			</SectionCard>
		</div>
	);
}

/** A file that isn't Markdown, shown as it is. */
const fenced = (text: string) => {
	const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(([marks]) => marks.length + 1)));
	return `${fence}\n${text}\n${fence}`;
};

type StartProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	/** Who it is: its sign and name, in one line. */
	readonly head: ReactNode;
	/** The way to where it comes from or whom it asks, for a reader who may open that. */
	readonly way?: { readonly label: string; readonly target: Target } | undefined;
	/** A few words on what it is for and where work goes, below the head. */
	readonly about: ReactNode;
	/** The colour of a specialist (`HUE`); left out, the quiet grey of a chat beside @ultimate. */
	readonly hue?: string | undefined;
	/** @ultimate's own chat: in its purple, as the handoff card. */
	readonly own?: boolean;
	readonly data: Readonly<Record<`data-${string}`, string>>;
};

/**
 * The start of a chat whose agent is no coordinator (@ultimate's own, a side chat, a specialist's), drawn as the handoff card: who it is, then what it was given. The
 * same facts, from the same places, so the two look alike wherever they show the same.
 */
export function StartCard({ session, conversation, head, way, about, hue, own, data }: StartProps) {
	return (
		<div className={hue === undefined ? styles.handoff : `${styles.handoff} ${hueClass}`} data-hue={hue} {...data}>
			<SectionCard className={own ? styles.card : hue === undefined ? undefined : styles.hued}>
				<SectionHead>
					{head}
					{way === undefined ? null : <Way label={way.label} target={way.target} />}
				</SectionHead>
				<div className={styles.about}>{about}</div>
				<StartedWith after={null} conversation={conversation} session={session} />
			</SectionCard>
		</div>
	);
}

/**
 * What the agent started with: its system prompt's sections, its tools and skills, the project memory, what `children`
 * add, and how large its context was at the first answer, counted from the entry `after` on (`null`: from the start), with
 * a brief or a `handoff`.
 */
function StartedWith({
	session,
	conversation,
	after,
	handoff = false,
	children,
}: Conversing & {
	readonly after: EntryRecord["id"] | null | undefined;
	readonly handoff?: boolean;
	readonly children?: ReactNode;
}) {
	const first = useFirstAnswer(session, conversation, after);
	return (
		<>
			<SystemPrompt answered={typeof first === "object"} conversation={conversation} session={session} />
			<Memory session={session} />
			{children}
			<div className={styles.foot}>
				<ContextAtStart
					first={first}
					session={session}
					with={after === null ? "contextCountedFirst" : handoff ? "contextCountedHandoff" : "contextCounted"}
				/>
			</div>
		</>
	);
}

/** An estimated size: the same text has the same one in the details of the context (`ultimate.context`). */
function Tokens({ count }: { readonly count: number }) {
	const { t, locale } = useMessages(messages);
	return t("tokens", about(count, locale));
}

/** The line above the card. */
const ForkLine = ({ children }: { readonly children: ReactNode }) => (
	<div className={styles.fork} data-ultimate-fork="">
		{children}
	</div>
);

function From({ branch, session }: { readonly branch: Branch; readonly session: SessionId }) {
	const { t } = useMessages(messages);
	return (
		<>
			{branch.topic === "" ? (
				<span className={styles.sign}>
					<CallSplitIcon />
				</span>
			) : (
				// On a phone its tab, right above, says it.
				<span className={styles.wide}>
					<TiledLabel {...branch} />
				</span>
			)}
			<span className={styles.from}>
				{t("forkedFrom")} <Starter session={session} startedBy={branch.startedBy} />
			</span>
			<span>· {t("when", branch.startedAt)}</span>
			<span className={styles.wide}>· {t("startsFresh")}</span>
		</>
	);
}

/** A link, for a reader who may open what it leads to. */
function Way({ label, target }: { readonly label: string; readonly target: Target }) {
	const links = useLinks();
	if (useLocate(target).kind !== "ready") return null;
	return (
		<a aria-label={label} className={styles.way} href={links.href(target)}>
			<OpenInNewIcon />
			<span>{label}</span>
		</a>
	);
}

const INDEX = ["index"] as const;

/** Read at the project: the memory's own rule for people. */
function Memory({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const { loading, thing, project } = useStanding(session);
	const hold = useThing(StandingKind, project, thing, INDEX);
	if (loading || (thing !== undefined && hold.kind === "loading")) return <Section label={<Blank />} />;
	const index = hold.kind === "ready" ? hold.held.data.index : null;
	if (index === null || thing === undefined) return null;
	return (
		<Section
			detail={
				<>
					· {t("memories", index.length)}
					<span className={styles.wide}> · {t("memoryTool")}</span>
				</>
			}
			end={<Way label={t("open")} target={{ kind: "thing", workspace: project, thing }} />}
			Icon={NeurologyIcon}
			label={t("projectMemory")}
		/>
	);
}

const NOTHING = [] as const;
type Conversing = { readonly session: SessionId; readonly conversation: ConversationKey };

function SystemPrompt({ session, conversation, answered }: Conversing & { readonly answered: boolean }) {
	const { t } = useMessages(messages);
	const hold = useHeld(StartPrompt, { session }, NOTHING);
	const prompt = hold.kind === "ready" ? hold.held.can.configure : undefined;
	const { overlap } = useAction(prompt);
	const [size, setSize] = useState<{
		readonly sections: number;
		readonly tools: number;
		readonly skills: number;
	} | null>(null);
	useEffect(() => {
		// It is written at the first request.
		if (prompt === undefined || !answered) return;
		let shown = true;
		void overlap((ctx) => prompt.size({ conversation }, ctx)).then((answer) => {
			if (shown && answer.kind === "done") setSize(answer.value);
		});
		return () => {
			shown = false;
		};
	}, [prompt, conversation, answered, overlap]);
	if (hold.kind === "loading")
		return (
			<>
				<Section label={<Blank />} />
				<Section label={<Blank />} />
				<Section label={<Blank />} />
			</>
		);
	if (prompt === undefined) return null;
	const rows = [
		{ of: "sections", label: "systemPrompt", detail: "systemPromptParts", Icon: DescriptionIcon },
		{ of: "tools", label: "tools", detail: "toolsParts", Icon: BuildIcon },
	] as const;
	return (
		<>
			{rows.map(({ of, label, detail, Icon }) => (
				<Section
					detail={<span className={styles.wide}>· {t(detail)}</span>}
					end={size === null ? undefined : <Tokens count={size[of]} />}
					Icon={Icon}
					key={of}
					label={t(label)}
				>
					<Parts conversation={conversation} key={String(answered)} of={of} prompt={prompt} />
				</Section>
			))}
			<SkillsRow conversation={conversation} count={size?.skills} prompt={prompt} session={session} />
		</>
	);
}

const sentence = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;

/** The skills the agent was told of, where each is from and which it read; with none, why, and where one goes. */
function SkillsRow({
	session,
	conversation,
	prompt,
	count,
}: Conversing & { readonly prompt: NonNullable<Reading>; readonly count: number | undefined }) {
	const { t } = useMessages(messages);
	const none = useNoSkills(session);
	if (count === undefined) return <Section Icon={CapIcon} label={t("skills")} />;
	if (count > 0)
		return (
			<Section
				detail={<span className={styles.wide}>· {t("skillsListed", count)}</span>}
				end={count}
				Icon={CapIcon}
				label={t("skills")}
			>
				<Parts conversation={conversation} of="skills" prompt={prompt} />
			</Section>
		);
	return (
		<Section
			detail={`· ${t("skillsNone")}${none === undefined ? "" : ` · ${t(`${none.why}Short`)}`}`}
			end={none === undefined ? undefined : <Way label={t("skillsSetting")} target={none.setting} />}
			Icon={CapIcon}
			label={t("skills")}
		>
			<div className={styles.group}>
				{/* On a phone the line above has no room for why. */}
				{none === undefined ? "" : `${sentence(t(`${none.why}Short`))} `}
				{t("addOne", PROJECT_SKILL)}
			</div>
		</Section>
	);
}

type Reading = Extract<ReturnType<typeof useHeld<typeof StartPrompt>>, { kind: "ready" }>["held"]["can"]["configure"];

type PartsProps = {
	readonly prompt: NonNullable<Reading>;
	readonly conversation: ConversationKey;
	readonly of: "sections" | "tools" | "skills";
};

function Parts({ prompt, conversation, of }: PartsProps) {
	const { t, locale } = useMessages(messages);
	const { overlap, error } = useAction(prompt);
	const [read, setRead] = useState<Prompt | null>();
	const [scripts, setScripts] = useState<readonly ScriptTools[]>([]);
	const inside = useRef<HTMLDivElement>(null);
	useEffect(() => {
		let shown = true;
		const fill = (change: () => void) => fillInPlace(inside.current, change);
		void overlap((ctx) => prompt.read({ conversation }, ctx)).then((answer) => {
			if (shown && answer.kind === "done") fill(() => setRead(answer.value));
		});
		if (of === "tools")
			void overlap((ctx) => prompt.scripts({ conversation }, ctx)).then((answer) => {
				if (shown && answer.kind === "done") fill(() => setScripts(answer.value));
			});
		return () => {
			shown = false;
		};
	}, [prompt, conversation, of, overlap]);
	if (error !== undefined) return <ErrorLine text={error} />;
	if (!read)
		return (
			<div className={styles.group} ref={inside}>
				{t(read === null ? "promptLater" : "loading")}
			</div>
		);
	if (of === "skills")
		return (
			<div ref={inside}>
				{read.skills.map(({ name, hint, path, home, read: whole, tokens }) => (
					<Section
						detail={`· ${[t(home ? "home" : "project"), ...(whole === null ? [] : [t("read")]), hint].join(" · ")}`}
						end={<Tokens count={tokens} />}
						key={path}
						label={name}
					>
						<pre className={styles.text}>
							{[hint, path, ...(whole === null ? [] : [t("readWhole", about(whole, locale))])].join("\n\n")}
						</pre>
					</Section>
				))}
			</div>
		);
	return (
		<div ref={inside}>
			{of === "tools" ? (
				<>
					<div className={styles.group}>{t("toolsDirect", read.tools.length)}</div>
					{read.tools.map(({ name, hint, text, tokens }) => (
						<Section detail={hint} end={<Tokens count={tokens} />} key={name} label={name}>
							<pre className={styles.text}>{text}</pre>
						</Section>
					))}
					<InScripts groups={scripts} />
				</>
			) : (
				shownSections(read.sections).map(({ part, label, where }) => (
					<Section
						detail={where === "" ? undefined : `· ${where}`}
						end={<Tokens count={part.tokens} />}
						key={part.name}
						label={label}
					>
						<pre className={styles.text}>{part.text}</pre>
					</Section>
				))
			)}
		</div>
	);
}

/** The tools of scripts, by the plugin they are from, under the title the Plugins page has for it. */
function InScripts({ groups }: { readonly groups: readonly ScriptTools[] }) {
	const { t } = useMessages(messages);
	const plugins = usePluginInfo(groups.flatMap(({ plugin }) => (plugin === "" ? [] : [plugin as PluginName])));
	if (groups.length === 0) return null;
	const named = groups
		.map((group) => ({ ...group, title: plugins?.get(group.plugin as PluginName)?.title ?? group.name }))
		.sort((a, b) => a.title.localeCompare(b.title));
	return (
		<>
			<div className={styles.group}>
				{t(
					"toolsInScripts",
					groups.reduce((sum, { tools }) => sum + tools.length, 0),
				)}
			</div>
			{named.map(({ name, plugin, title, tools }) =>
				plugins === undefined ? (
					<Section key={name} label={<Blank />} />
				) : (
					<Section
						detail={tools.map((tool) => tool.name).join(", ")}
						end={tools.length}
						key={name}
						label={plugin === "" ? t("mcpServer", title) : title}
					>
						<div className={styles.nested}>
							{tools.map((tool) => (
								<Section detail={tool.hint} key={tool.name} label={tool.name}>
									<pre className={styles.text}>{tool.text}</pre>
								</Section>
							))}
						</div>
					</Section>
				),
			)}
		</>
	);
}

const promptOf = ({ usage }: AssistantMessage) => usage.input + usage.cacheRead + usage.cacheWrite;

/** The first answer among `entries` whose provider counted its prompt. */
function measured(entries: readonly EntryRecord[]): AssistantMessage | undefined {
	for (const { model } of entries)
		for (const message of model ?? []) if (message.role === "assistant" && promptOf(message) > 0) return message;
	return undefined;
}

/** How many entries from the task on the first answer is looked for. */
const LOOKED = 50;

/**
 * The first answer after the task `entry` (`null`: from the start), with the provider's own count of what it was sent;
 * `waiting` before there is one, none where it isn't found.
 */
function useFirstAnswer(
	session: SessionId,
	conversation: ConversationKey,
	entry: EntryRecord["id"] | null | undefined,
): AssistantMessage | "loading" | "waiting" | undefined {
	const hold = useHeld(AgentConversation, { session, conversation }, NOTHING);
	const read = hold.kind === "ready" ? hold.held.can.read : undefined;
	const { overlap } = useAction(read);
	const [first, setFirst] = useState<AssistantMessage | "loading" | undefined>("loading");
	// The view moves with every word: followed only until there is an answer.
	const view = useWatch(first === "loading" ? read?.view : undefined) as ConversationView | null | undefined;
	const answered = view != null && measured(view.entries) !== undefined;
	useEffect(() => {
		if (read === undefined || entry === undefined || !answered) return;
		let shown = true;
		const from = entry === null ? {} : { minEntry: entry };
		void overlap((ctx) => read.entries({ ...from, order: "ascending", limit: LOOKED }, ctx)).then((answer) => {
			// Durable's entries, as the transcript's own.
			if (shown && answer.kind === "done") setFirst(measured(answer.value.items as EntryRecord[]));
		});
		return () => {
			shown = false;
		};
	}, [read, entry, answered, overlap]);
	return first === "loading" && view != null && !answered ? "waiting" : first;
}

function ContextAtStart(props: {
	readonly first: ReturnType<typeof useFirstAnswer>;
	readonly session: SessionId;
	/** What it was counted with: the chat's first message, a brief or a handoff. */
	readonly with: "contextCountedFirst" | "contextCounted" | "contextCountedHandoff";
}) {
	const { first, session } = props;
	const { t, locale } = useMessages(messages);
	const models = useSessionModels(session, "own");
	if (first === undefined) return null;
	if (typeof first === "string")
		return <Section detail={first === "waiting" ? t("contextLater") : null} label={t("contextAtStart")} />;
	// The answer names its model, not which provider here it came through: left out where those differ.
	const windows = new Set(
		(models.kind === "ready" ? models.rows : [])
			.flatMap((row) => row.models)
			.filter(({ model }) => model === first.model)
			.map(({ contextWindow }) => contextWindow),
	);
	const [window] = windows.size === 1 ? windows : [];
	const size = window === undefined ? undefined : short(window, locale);
	return (
		<Section
			detail={
				<>
					{t("contextTokens", short(promptOf(first), locale), size)}
					<span className={styles.wide}> · {t(props.with)}</span>
				</>
			}
			label={t("contextAtStart")}
		/>
	);
}
