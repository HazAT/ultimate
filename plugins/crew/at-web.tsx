// Other agents behind @ in the message box: the list, the line that says where a message goes, its sending, and in the chat
// what was asked and what came back. Only a message that begins with such a name goes there, only from a session's main chat,
// and only while that line stands. A specialist of the project goes there too: in a new chat of it, which starts as it is sent.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Composer as Box, Button, Chip } from "@earendil-works/elanor-react";
import {
	type Context,
	type Ctx,
	collect,
	type FacetHost,
	type FacetSelf,
	type Host,
	idOf,
	isChordError,
	type ParamsOf,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	sleep,
	ThingsList,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MentionPart, Mentions, mentionPart, rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { AgentConversation, AgentKind, type SendPart } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	useAction,
	useHeld,
	useHeldEach,
	useHost,
	useLocate,
	useMe,
	useMessages,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ChipProps,
	type MentionChip,
	type MentionTypeEntry,
	MentionTypes,
	type SourceItem,
	type SourceProps,
} from "@earendil-works/pi-roam/v1/web/mentions";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	Composer,
	type ComposerProps,
	composerPart,
	type EntryRendererProps,
	entryRenderer,
} from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type ComponentType,
	createContext,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { GlobalKind, StandingKind } from "../agent/contract.ts";
import { type Branch, RepositoryKind } from "../branches/contract.ts";
import { CoordinatorSign, UltimateSign, ultimateSignOf, useUltimateOf } from "../branches/contract.web.ts";
import { AboveComposer, inMainChat } from "../shared/above-composer.tsx";
import { EventCard, type Tone } from "../shared/event-card.tsx";
import { firstSentence, firstWords } from "../shared/first-words.ts";
import { Guard, guarded, saying } from "../shared/guard.tsx";
import { Return } from "../shared/icons.tsx";
import { wrapPart } from "../shared/replace-parts.tsx";
import { nearest } from "../shared/things.ts";
import { type Sign, type SpecialistId, SpecialistsKind } from "../specialists/contract.ts";
import { SpecialistSign, useSpecialistOf } from "../specialists/contract.web.ts";
import styles from "./at.module.css";
import {
	type Addressed,
	AgentMention,
	type AgentSubject,
	type AnsweredData,
	AnsweredEntry,
	type AskedData,
	AskedEntry,
	addressedIn,
	BACK_LABEL,
	BackMention,
	CoordinatorMention,
	type CrossEnd,
	Crossings,
	HeardEntry,
	OWN_LABEL,
	SEND_MS,
	SpecialistMention,
	type SpecialistSubject,
	type Which,
} from "./at.ts";
import { messages } from "./messages.ts";
import { crewPlugin } from "./plugin.ts";
import { Way } from "./side-view.tsx";

const CHILDREN = ["info", "children"] as const;
const LIST = ["list"] as const;
const SESSION = ["session"] as const;
const BRANCHES = ["branches"] as const;
const NOTHING = [] as const;

type Loads = { readonly kind: string };
const isLoading = ({ kind }: Loads) => kind === "loading";

/** Which of `sessions` this person may write to; `undefined` while that isn't known of all. */
function useWritable(sessions: readonly SessionId[]): ReadonlySet<SessionId> | undefined {
	const lists = useHeldEach(
		ThingsList,
		sessions.map((workspace) => ({ workspace, kind: AgentKind.name, from: "here" as const })),
		LIST,
	);
	const things = lists.flatMap((list, at) => {
		const row = list.kind === "ready" ? list.held.data.list.rows[0] : undefined;
		const thing = row && idOf(AgentKind, row);
		return thing === undefined ? [] : [{ workspace: sessions[at] as WorkspaceId, thing }];
	});
	const agents = useHeldEach(AgentKind.contract, things, NOTHING);
	if (lists.some(isLoading) || agents.some(isLoading)) return undefined;
	return new Set(
		agents.flatMap((agent, at) =>
			agent.kind === "ready" && agent.held.can.send !== undefined ? [things[at]!.workspace as SessionId] : [],
		),
	);
}

type Found = {
	readonly session: SessionId;
	readonly label: string;
	readonly hint: string;
	readonly is: Which;
	readonly icon: ComponentType;
};

/** How long the list waits for ours, so that they stand on top, in ms. */
const PATIENCE = 1_500;

/** What the list offers: an agent's session, or a specialist. */
type Listed<S> = {
	readonly key: string;
	readonly subject: S;
	readonly label: string;
	readonly hint: string;
	readonly icon: ComponentType;
};

const inOrder = (at: number) => at / 100;

/** Reports those of `all` that `query` names, in their order; the list waits a while for what isn't known yet. */
function useReport<S extends AgentSubject | SpecialistSubject>(
	{ query, base, report }: SourceProps<S>,
	all: readonly Listed<S>[] | undefined,
	/** How far below the best match the one at `at` stands where names match alike. */
	below = inOrder,
): void {
	const known = useKept(all);
	const [late, setLate] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setLate(true), PATIENCE);
		return () => clearTimeout(timer);
	}, []);
	useEffect(() => {
		if (!base) return report({ query, items: [], done: true });
		if (known === undefined) return late ? report({ query, items: [], done: false }) : undefined;
		const items = known.flatMap(({ key, subject, label, hint, icon }, at): SourceItem<S>[] => {
			// An @ultimate is found by "ultimate" too, whatever its project's name.
			const isUltimate = "is" in subject && subject.is !== "coordinator";
			const rank = Math.max(rankLabel(query, label), isUltimate ? rankLabel(query, OWN_LABEL) : 0);
			// Characters in order alone, as a path has them, are no name.
			if (query.trim() !== "" && rank < 50) return [];
			return [{ key, subject, label, hint, icon, score: rank + 2 - below(at) }];
		});
		report({ query, items: items.slice(0, 20), done: true });
	}, [query, base, known, late, report, below]);
}

/** The same array while what it says is the same. */
function useKept<S>(now: readonly Listed<S>[] | undefined): readonly Listed<S>[] | undefined {
	const kept = useRef(now);
	const same =
		now?.length === kept.current?.length &&
		now?.every((each, at) => {
			const before = kept.current?.[at];
			return (
				before !== undefined &&
				(["key", "label", "hint", "icon"] as const).every((key) => before[key] === each[key]) &&
				JSON.stringify(before.subject) === JSON.stringify(each.subject)
			);
		});
	if (!same) kept.current = now;
	return kept.current;
}

/** The @ultimate of the project of `place`, those of the other projects, and the one above all; `undefined` while it loads. */
function useUltimates(place: WorkspaceId): readonly Found[] | undefined {
	const { t } = useMessages(messages);
	const pi = useWorkspace(PI_WORKSPACE, CHILDREN);
	const children = pi.kind === "ready" ? pi.held.data.children.rows : undefined;
	const projects = useMemo(
		() =>
			(children ?? [])
				.filter(({ kind, presence }) => kind === Project.name && presence.kind === "present")
				.sort((a, b) => a.name.localeCompare(b.name)),
		[children],
	);
	const lists = useHeldEach(
		ThingsList,
		projects.map(({ workspace }) => ({ workspace, kind: StandingKind.name, from: "here" as const })),
		LIST,
	);
	const things = lists.flatMap((list, at) => {
		const row = list.kind === "ready" ? list.held.data.list.rows[0] : undefined;
		const thing = row && idOf(StandingKind, row);
		return thing === undefined ? [] : [{ thing, project: projects[at]! }];
	});
	const standings = useHeldEach(
		StandingKind.contract,
		things.map(({ thing, project: { workspace } }) => ({ workspace, thing })),
		SESSION,
	);
	const root = pi.kind === "ready" ? [pi.held.data.info.workspace] : [];
	const above = useHeldEach(
		ThingsList,
		root.map((workspace) => ({ workspace, kind: GlobalKind.name, from: "here" as const })),
		LIST,
	);
	const tops = above.flatMap((list, at) => {
		const row = list.kind === "ready" ? list.held.data.list.rows[0] : undefined;
		const thing = row && idOf(GlobalKind, row);
		return thing === undefined ? [] : [{ workspace: root[at]!, thing }];
	});
	const [global] = useHeldEach(GlobalKind.contract, tops, SESSION);
	const here = useThings(place, { kind: StandingKind });
	const own = here.kind === "ready" ? here.rows.findLast(({ hidden }) => !hidden)?.from : undefined;
	const found: Found[] = things.flatMap(({ project: { workspace, name } }, at) => {
		const standing = standings[at];
		const session = standing?.kind === "ready" ? standing.held.data.session : null;
		if (session === null) return [];
		const isOwn = workspace === own;
		return [
			{
				session,
				label: name,
				hint: t(isOwn ? "crossOwn" : "crossUltimate"),
				is: isOwn ? "own" : "other",
				icon: tileOf(workspace),
			} as const,
		];
	});
	const globalAt = global?.kind === "ready" ? global.held.data.session : null;
	if (globalAt !== null)
		found.push({
			session: globalAt,
			label: t("crossGlobalName"),
			hint: t("crossGlobal"),
			is: "global",
			icon: tileOf(null),
		});
	// In a coordinator's chat or a side conversation, the project's own comes first.
	found.sort((a, b) => Number(b.is === "own") - Number(a.is === "own"));
	const writable = useWritable(found.map(({ session }) => session));
	const loads =
		[pi, here, ...above, ...lists, ...standings].some(isLoading) || (global !== undefined && isLoading(global));
	return loads || writable === undefined ? undefined : found.filter(({ session }) => writable.has(session));
}

/** The open coordinators of the project of `place`; `undefined` while they load. */
function useCoordinators(place: WorkspaceId): readonly Found[] | undefined {
	const { t } = useMessages(messages);
	const list = useThings(place, { kind: RepositoryKind });
	const row = list.kind === "ready" ? list.rows.findLast(({ hidden }) => !hidden) : undefined;
	const hold = useThing(RepositoryKind, place, row && idOf(RepositoryKind, row), BRANCHES);
	const branches = hold.kind === "ready" ? hold.held.data.branches.rows : [];
	const found = branches.flatMap(({ session, topic, title, hue, stopped, cleanup }): Found[] =>
		session === null || cleanup.state !== "none"
			? []
			: [
					{
						session,
						label: topic || title,
						hint: t(stopped === null ? "crossCoordinator" : "crossStuck"),
						is: "coordinator",
						icon: signOf(hue),
					},
				],
	);
	const writable = useWritable(found.map(({ session }) => session));
	const loads = isLoading(list) || (row !== undefined && isLoading(hold));
	return loads || writable === undefined ? undefined : found.filter(({ session }) => writable.has(session));
}

/** A specialist this person may start a chat with from some place. */
type Reachable = Listed<SpecialistSubject>;

/**
 * The specialists of the project of `place` that this person may start a chat with, but for the one whose chat `place` is;
 * `undefined` while they load.
 */
function useSpecialists(place: WorkspaceId): readonly Reachable[] | undefined {
	const list = useThings(place, { kind: SpecialistsKind });
	const row = list.kind === "ready" ? list.rows.findLast(({ hidden }) => !hidden) : undefined;
	const project = row?.from ?? place;
	// Held at the project: a guest of one chat holds none there.
	const hold = useThing(SpecialistsKind, project, row && idOf(SpecialistsKind, row), SPECIALISTS);
	if (isLoading(list) || (row !== undefined && isLoading(hold))) return undefined;
	if (hold.kind !== "ready") return [];
	// Read either way: who may start none follows the list too, as a role may change.
	const { specialists } = hold.held.data;
	if (hold.held.can.use === undefined) return [];
	return specialists.flatMap(({ id, is, gone, chats }): Reachable[] =>
		is === null || gone || chats.includes(place as SessionId)
			? []
			: [
					{
						key: `${project}/${id}`,
						subject: { project, id },
						label: is.name,
						hint: is.description,
						icon: specialistTileOf(is.sign),
					},
				],
	);
}
const SPECIALISTS = ["specialists"] as const;

const placeOf = ({ where }: SourceProps<never>) => where.session ?? where.workspace;

/** Those of `found` but the agent of `place` itself, as the list offers them. */
const listedOf = (found: readonly Found[] | undefined, place: WorkspaceId) =>
	found?.flatMap(({ session, label, hint, is, icon }): Listed<AgentSubject>[] =>
		session === place ? [] : [{ key: session, subject: { session, is }, label, hint, icon }],
	);

function Ultimates(props: SourceProps<AgentSubject>) {
	useReport(props, listedOf(useUltimates(placeOf(props)), placeOf(props)));
	return null;
}

function Coordinators(props: SourceProps<AgentSubject>) {
	useReport(props, listedOf(useCoordinators(placeOf(props)), placeOf(props)));
	return null;
}

/** Between the first of the agents' list, this project's @ultimate, and the second. */
const byProject = (at: number) => 0.001 + at / 100_000;

function Specialists(props: SourceProps<SpecialistSubject>) {
	// Right after this project's @ultimate, before the others: they are what this chat's project has.
	useReport(props, useSpecialists(placeOf(props)), byProject);
	return null;
}

/**
 * Makes a name typed in full, and a space after it, what a pick from the list is, at the start of a message: Pi Roam leaves
 * it as text, as a project's place has the same name as its @ultimate. Only as the space is typed: whoever turns the name
 * back into text keeps the text.
 */
function Typed({ session, text }: { readonly session: SessionId; readonly text: string }) {
	const agents = [
		...(listedOf(useUltimates(session), session) ?? []).map((each) => ({ ...each, type: AgentMention.name })),
		...(listedOf(useCoordinators(session), session) ?? []).map((each) => ({
			...each,
			type: CoordinatorMention.name,
		})),
		...(useSpecialists(session) ?? []).map((each) => ({ ...each, type: SpecialistMention.name })),
	];
	const { insert, getValue } = Box.useActions<MentionChip>();
	const before = useRef(text);
	const typed = text.slice(1, -1).toLowerCase();
	const was = before.current;
	const named = agents.filter((each) => each.label.toLowerCase() === typed);
	const longer = agents.some(({ label }) => label.toLowerCase().startsWith(`${typed} `));
	const [found] = text === `${was} ` && named.length === 1 && !longer ? named : [];
	useEffect(() => {
		before.current = text;
	}, [text]);
	useEffect(() => {
		if (found === undefined) return;
		const { type, subject, label } = found;
		// Where only one thing has the name, Pi Roam's own list does this first.
		const timer = setTimeout(() => {
			if (getValue().length === 1 && getValue()[0] === text)
				insert([{ kind: "mention", id: uuidv7(), label, type, subject }, " "], {
					at: { start: 0, end: text.length },
				});
		});
		return () => clearTimeout(timer);
	});
	return null;
}

const tiles = new Map<WorkspaceId | null, ComponentType>();
/** An Ultimate's sign in the list: its project's, or the U of the one above all. One component per project, as the list wants one. */
function tileOf(project: WorkspaceId | null): ComponentType {
	const made =
		tiles.get(project) ??
		(() => (
			<span className={styles.sign}>
				<UltimateSign project={project} />
			</span>
		));
	tiles.set(project, made);
	return made;
}
const Tile = tileOf(null);
const signs = new Map<Branch["hue"], ComponentType>();
/** One component per colour, as the list wants a component. */
function signOf(hue: Branch["hue"]): ComponentType {
	const made =
		signs.get(hue) ??
		(() => (
			<span className={styles.sign}>
				<CoordinatorSign hue={hue} />
			</span>
		));
	signs.set(hue, made);
	return made;
}
const PlainSign = signOf(null);
const specialistTiles = new Map<Sign | undefined, ComponentType>();
/** A specialist's sign in the list, one component per sign. */
function specialistTileOf(sign: Sign | undefined): ComponentType {
	const made =
		specialistTiles.get(sign) ??
		(() => (
			<span className={styles.sign}>
				<SpecialistSign sign={sign} />
			</span>
		));
	specialistTiles.set(sign, made);
	return made;
}
const StarSign = specialistTileOf(undefined);

/** The way back at the end of such a message, by that chat's name for who may open it. */
function BackChip({ subject, WithTooltip }: ChipProps<{ readonly session: SessionId }>) {
	const { t } = useMessages(messages);
	const at = useLocate({ kind: "workspace", workspace: subject.session });
	return (
		<WithTooltip render={<Chip.Root density="compact" variant="soft" />} tooltip={t("crossBackWhat")}>
			<Chip.Icon>
				<Return />
			</Chip.Icon>
			<Chip.Label>{at.kind === "ready" ? <ChatName session={subject.session} /> : t("crossBack")}</Chip.Label>
		</WithTooltip>
	);
}

/** A specialist by its sign and name. */
function SpecialistChip({ subject, label, WithTooltip }: ChipProps<SpecialistSubject>) {
	const { t } = useMessages(messages);
	const list = useThings(subject.project, { kind: SpecialistsKind });
	const row = list.kind === "ready" ? list.rows.findLast(({ hidden }) => !hidden) : undefined;
	const hold = useThing(SpecialistsKind, subject.project, row && idOf(SpecialistsKind, row), SPECIALISTS);
	const one = hold.kind === "ready" ? hold.held.data.specialists.find(({ id }) => id === subject.id) : undefined;
	return (
		<WithTooltip
			render={<Chip.Root density="compact" variant="soft" />}
			tooltip={one?.is?.description ?? t("crossSpecialist")}
		>
			<Chip.Icon>
				<SpecialistSign sign={one?.is?.sign} />
			</Chip.Icon>
			<Chip.Label>{label}</Chip.Label>
		</WithTooltip>
	);
}

/** An @ultimate by the sign of its project, or the U of the one above all: the type's own sign is the latter's. */
function AgentChip({ subject, label, WithTooltip }: ChipProps<AgentSubject>) {
	const { t } = useMessages(messages);
	const Icon = useAgentIcon(subject.session, subject.is);
	return (
		<WithTooltip render={<Chip.Root density="compact" variant="soft" />} tooltip={t(hintOf[subject.is])}>
			<Chip.Icon>
				<span className={styles.sign}>
					<Icon />
				</span>
			</Chip.Icon>
			<Chip.Label>{label}</Chip.Label>
		</WithTooltip>
	);
}
const hintOf = {
	own: "crossOwn",
	other: "crossUltimate",
	global: "crossGlobal",
	coordinator: "crossCoordinator",
	specialist: "crossSpecialist",
} as const satisfies Readonly<Record<Which, string>>;

/** A chat's name for who may read it: one may see a session and not its chat. */
function ChatName({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const agent = useSessionAgent(session, NOTHING);
	const hold = useWorkspace(session, INFO);
	const info = hold.kind === "ready" ? hold.held.data.info : undefined;
	return agent.kind === "ready" && info?.present ? info.name : t("crossBack");
}
const INFO = ["info"] as const;

/**
 * An agent or a specialist (`keyOf`), and the id of the chip that names it: a draft keeps it in any tab and over a reload, a
 * pasted name has another.
 */
type Named = { readonly to: string; readonly chip: string };

/** Whom a message is for, as one string. */
const keyOf = (to: Addressed["to"]) => ("session" in to ? to.session : `${to.project}/${to.id}`);

/**
 * What the line told the box around it. Nothing leaves for another agent than the one it names in that moment, or named as a
 * message left the box whose files were still uploading.
 */
type Told = {
	/** The line stands there. */
	stands: boolean;
	/** The box itself is gone. */
	gone: boolean;
	named: Named | undefined;
	/** Messages that wait for their files, by the files' names. */
	readonly waiting: (Named & { readonly files: readonly string[] })[];
};
const LineStands = createContext<Told | undefined>(undefined);

const Line = inMainChat(({ session }) => {
	const { t } = useMessages(messages);
	const stands = useContext(LineStands);
	useLayoutEffect(() => {
		if (stands === undefined) return;
		stands.stands = true;
		return () => {
			stands.stands = false;
		};
	}, [stands]);
	const value = Box.useValue((now: readonly (string | MentionChip)[]) => now);
	const actions = Box.useActions<MentionChip>();
	const to = stands === undefined ? undefined : addressedIn(value);
	const crossings = useHeld(Crossings, { session }, OPEN);
	const me = useMe();
	const open = crossings.kind === "ready" && me?.kind === "person" ? crossings.held.data.open : [];
	const leaving = open.filter(
		({ step, person }) => step === "sending" && me?.kind === "person" && person === me.person,
	);
	const turn = ({ at, here }: Addressed) => {
		const chip = value[at] as MentionChip;
		const start = value.slice(0, at).reduce((sum, part) => sum + (typeof part === "string" ? part.length : 1), 0);
		const { here: _, ...subject } = chip.subject as AgentSubject;
		const turned = { ...chip, id: uuidv7(), subject: here ? subject : { ...subject, here: true as const } };
		actions.insert(turned, { at: { start, end: start + 1 } });
		if (!matchMedia("(pointer: coarse)").matches) actions.focus({ at: "end" });
	};
	const [only] = value;
	if (stands !== undefined && value.length === 1 && typeof only === "string" && only.startsWith("@"))
		return <Typed session={session} text={only} />;
	if (to === undefined && leaving.length === 0) return null;
	return (
		<AboveComposer>
			{leaving.length === 0 ? null : (
				<div className={styles.line} data-ultimate-cross-line="leaving">
					<span className={styles.words}>{t("crossOnItsWay")}</span>
				</div>
			)}
			{to === undefined ? null : to.here ? (
				<Stays onTurn={() => turn(to)} to={to} />
			) : (
				<Goes
					chip={(value[to.at] as MentionChip).id}
					files={filesIn(value)}
					onTurn={() => turn(to)}
					session={session}
					to={to}
					told={stands!}
				/>
			)}
		</AboveComposer>
	);
});
const OPEN = ["open"] as const;

type Turns = { readonly to: Addressed; readonly onTurn: () => void };

function Stays({ to, onTurn }: Turns) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.line} data-ultimate-cross-line="here">
			<span className={styles.words}>{t("crossStays", to.label)}</span>
			<Button density="compact" hierarchy="secondary" onClick={onTurn}>
				{t("crossSendThere")}
			</Button>
		</div>
	);
}

/** The names of the files in `value` that are still uploading. */
const filesIn = (value: readonly (string | { readonly kind: string; readonly label: string })[]) =>
	value.flatMap((part) => (typeof part !== "string" && part.kind === "upload" ? [part.label] : []));

/** Who an agent is, seen from here. */
type Shown = { readonly which: Which; readonly label: string };

/**
 * The agent of `to` as it is seen from `session` now, a specialist's chat this person may open too; `undefined`: this person
 * can't write to it from there.
 */
function useAgent(session: SessionId, to: SessionId): Shown | "loading" | undefined {
	const [ultimates, coordinators] = [useUltimates(session), useCoordinators(session)];
	const specialist = useSpecialistOf(to);
	const found = [...(ultimates ?? []), ...(coordinators ?? [])].find((each) => each.session === to);
	if (found !== undefined) return to === session ? undefined : { which: found.is, label: found.label };
	if (typeof specialist === "object" && to !== session)
		return { which: "specialist", label: specialist.is?.name ?? specialist.id };
	return ultimates === undefined || coordinators === undefined || specialist === "loading" ? "loading" : undefined;
}

/** Whom a message begins with, as it is seen from `session` now. */
function useAddressed(session: SessionId, to: Addressed["to"]): Shown | "loading" | undefined {
	const agent = useAgent(session, "session" in to ? to.session : session);
	const specialists = useSpecialists(session);
	if ("session" in to) return agent;
	if (specialists === undefined) return "loading";
	const found = specialists.find(({ subject }) => subject.project === to.project && subject.id === to.id);
	return found && { which: "specialist", label: found.label };
}

/** Named by who that agent is now, seen from here: what the chip says may come from another chat. */
function Goes(
	props: Turns & {
		readonly session: SessionId;
		readonly told: Told;
		readonly chip: string;
		readonly files: readonly string[];
	},
) {
	const { to, onTurn, session, told, chip, files } = props;
	const { t } = useMessages(messages);
	const found = useAddressed(session, to.to);
	const known = typeof found === "object";
	const uploading = useRef(files);
	useLayoutEffect(() => {
		uploading.current = files;
	});
	const key = keyOf(to.to);
	useLayoutEffect(() => {
		if (!known) return;
		const { waiting } = told;
		const named = { to: key, chip };
		told.named = named;
		return () => {
			told.named = undefined;
			if (uploading.current.length > 0) waiting.push({ ...named, files: uploading.current });
		};
	}, [known, told, key, chip]);
	return (
		<div className={styles.line} data-ultimate-cross-line={known ? "there" : "unknown"}>
			<span className={styles.words}>
				{known ? (
					<>
						{t("crossTo")} <b>{nameOf(found, t)}</b>, {t("crossGoes")}
					</>
				) : (
					t(found === "loading" ? "crossLooking" : "crossUnknown", to.label)
				)}
			</span>
			<Button density="compact" hierarchy="secondary" onClick={onTurn}>
				{t("crossKeep")}
			</Button>
		</div>
	);
}

const useWords = () => useMessages(messages).t;
type T = ReturnType<typeof useWords>;

function nameOf({ which, label }: { readonly which: Which; readonly label: string }, t: T): string {
	switch (which) {
		case "own":
			return t("crossToOwn");
		case "global":
			return t("crossToGlobal");
		case "coordinator":
			return t("crossToCoordinator", label);
		case "other":
			return t("crossToOther", label);
		case "specialist":
			return t("crossToSpecialist", label);
	}
}

type Wrapped = ComposerProps & { readonly BuiltIn: ComponentType<ComposerProps> };

/** Its name on a card. */
const calledOf = ({ which, label }: { readonly which: Which; readonly label: string }, t: T): string =>
	which === "own" ? "@ultimate" : which === "global" ? t("crossToGlobal") : label || t("crossNameless");

/** Pi Roam's message box, whose messages to another agent leave from here; where ours breaks, its own alone. */
function Crossing({ BuiltIn, ...props }: Wrapped) {
	return (
		<Guard fallback={<BuiltIn {...props} />} what="messages to other agents">
			<Sending {...props} BuiltIn={BuiltIn} />
		</Guard>
	);
}

function Sending({ BuiltIn, ...props }: Wrapped) {
	const { t } = useMessages(messages);
	const host = useHost();
	const [told] = useState<Told>(() => ({ stands: false, gone: false, named: undefined, waiting: [] }));
	useLayoutEffect(() => {
		told.gone = false;
		return () => {
			told.gone = true;
		};
	}, [told]);
	const { session } = props.where;
	const send: ComposerProps["send"] = async (parts, how, context, handOver) => {
		const to = addressedIn(parts);
		if (session === undefined || to === undefined || to.here) return props.send(parts, how, context, handOver);
		const sent = parts.flatMap((part) => (typeof part === "string" ? [] : [part.label]));
		const waited = told.waiting.findIndex(
			(each) => each.to === keyOf(to.to) && each.files.every((file) => sent.includes(file)),
		);
		const named = waited === -1 ? told.named : told.waiting.splice(waited, 1)[0];
		if (named?.to !== keyOf(to.to)) {
			// In a thread, or where the line failed: there a name only names.
			if (!told.stands && !told.gone) return props.send(parts, how, context, handOver);
			throw new Error(t("crossUnseen", to.label));
		}
		// Another way picked in Send's menu than the line says: neither is guessed.
		if (how.to !== (props.chat?.on ? "people" : "agent")) throw new Error(t("crossPicked", to.label));
		const rest = without(parts, to.at);
		if (rest.length === 0) throw new Error(t("crossNothing"));
		const key = `${named.chip}:${sumOf(JSON.stringify([keyOf(to.to), rest]))}`;
		const times = left.get(key) ?? 0;
		left.set(key, times + 1);
		const leaving = { session, to, parts: rest, whenBusy: how.whenBusy, id: `${key}:${times}` };
		try {
			await cross(host as Host<PiRoamPrincipal>, leaving, t, context);
		} catch (error) {
			// It comes back into the box, and sent again it is the same message.
			left.set(key, times);
			throw error;
		}
	};
	return (
		<LineStands value={told}>
			<BuiltIn {...props} send={send} />
		</LineStands>
	);
}

/** `parts` without the name at `at`; empty where nothing else is said. */
function without(parts: readonly SendPart[], at: number): SendPart[] {
	const after = parts.slice(at + 1);
	if (typeof after[0] === "string") after[0] = after[0].trimStart();
	const rest = [...parts.slice(0, at), ...after].filter((part) => part !== "");
	return rest.every((part) => typeof part === "string" && part.trim() === "") ? [] : rest;
}

type Leaving = {
	readonly session: SessionId;
	readonly to: Addressed;
	readonly parts: SendPart[];
	readonly whenBusy: "steer" | "followUp";
	readonly id: string;
};

/** It isn't there, and trying again helps nobody. */
class Refused extends Error {}

/** How long one try may take, in ms. */
const TRY_MS = 15_000;

/** How often the same words left this page behind the same chip: a message copied within the box is another one. */
const left = new Map<string, number>();

/** A short sum of `text`, which tells an edited message from the one before. No secret, and there without a secure page. */
function sumOf(text: string): string {
	let [a, b] = [0xdeadbeef, 0x41c6ce57];
	for (let at = 0; at < text.length; at++) {
		const code = text.charCodeAt(at);
		a = Math.imul(a ^ code, 2654435761);
		b = Math.imul(b ^ code, 1597334677);
	}
	return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** Sends it over this person's own connection, by Pi Roam's rules for what they may do there. */
async function cross(host: Host<PiRoamPrincipal>, leaving: Leaving, t: T, context: Context): Promise<void> {
	const { session, to, parts, whenBusy, id } = leaving;
	const text = parts
		.map((part) => (typeof part === "string" ? part : `@${part.label}`))
		.join("")
		.trim();
	const limited = () => withAbortSignal(AbortSignal.timeout(TRY_MS), context);
	// Once for each message: tried or sent again, it goes to the chat it went to.
	const whom = to.to;
	const isNew = !("session" in whom);
	const target = isNew
		? (chats.get(id) ?? (await host.root((root) => started(whom, t, root), limited())))
		: whom.session;
	if (isNew) chats.set(id, target);
	const attempt = async (root: Ctx<PiRoamPrincipal>) => {
		const crossings = await root.get(Crossings, { session });
		// Before each try: this page may have slept, and the server waits only so long.
		const expect = () => crossings.expect({ cross: id, to: target, text }, root);
		const there = { session: target, conversation: (await expect()).conversation };
		const since = Date.now();
		const unread = await unreadable(there, parts, root);
		if (unread !== undefined) throw new Refused(t("crossUnreadable", to.label, unread));
		const feed = withTicks(await root.get(AgentConversation, there), "send");
		if (feed === undefined) throw new Refused(t("crossNoWrite"));
		const back = mentionPart(BackMention, { session }, BACK_LABEL);
		if (isNew) await titled(target, firstSentence(text, 60), t, root);
		await feed.submit({ parts: [...parts, " ", back], whenBusy, requestId: id }, root);
		if (Date.now() - since > TRY_MS) await expect();
	};
	const arrived = () =>
		host.root(
			async (root) => (await (await root.get(Crossings, { session })).drop({ cross: id }, root)).arrived,
			limited(),
		);
	for (const until = Date.now() + SEND_MS; ; await sleep(1_000, context))
		try {
			await host.root(attempt, limited());
			break;
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			const isRefused =
				error instanceof Refused || isChordError(error, "forbidden") || isChordError(error, "invalid");
			if (!isRefused && Date.now() < until) continue;
			// A try before may have arrived and only its reply been lost.
			// biome-ignore lint/plugin/empty-fallback: not known to be there means it is sent again, and the same words sent again are the same message.
			const isThere = await arrived().catch(() => undefined);
			if (isThere) break;
			// Still on its way, maybe: the same words sent again are the same message.
			if (!isRefused || isThere === undefined) throw new Error(t("crossLate"));
			throw error;
		}
}

/** The chat each message to a specialist went to, by the message's id. */
const chats = new Map<string, SessionId>();

/**
 * A chat with specialist `id` of `project` in this person's name, as its row's + starts one: their last one while nobody wrote
 * in it, else a new one.
 */
async function started(
	{ project, id }: { readonly project: WorkspaceId; readonly id: string },
	t: T,
	root: Ctx<PiRoamPrincipal>,
): Promise<SessionId> {
	const row = await nearest(project, SpecialistsKind.name, "here", root);
	const thing = row && idOf(SpecialistsKind, row);
	const use = thing && withTicks(await root.get(SpecialistsKind.contract, { workspace: project, thing }), "use");
	if (use === undefined) throw new Error(t("crossNoStart"));
	return (await use.start({ id: id as SpecialistId, called: t("crossNewChat") }, root)).session;
}

/** Names a new chat `name` right before the message goes there: from it, it would be named with the way back at its end. */
async function titled(session: SessionId, name: string, t: T, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const place = await root.get(Workspace, { workspace: session });
	if (name !== "" && place.info.value.name === t("crossNewChat"))
		await withTicks(place, "rename")?.setName({ name }, root);
}

/** The first file, picture or other thing in `parts` that the agent there can't read, by its label. */
async function unreadable(
	at: ParamsOf<typeof Mentions>,
	parts: readonly SendPart[],
	root: Ctx<PiRoamPrincipal>,
): Promise<string | undefined> {
	const mentions = parts.filter((part): part is MentionPart => typeof part !== "string");
	if (mentions.length === 0) return undefined;
	const checked = withTicks(await root.get(Mentions, at), "send");
	const asked = mentions.map(({ type, subject }) => ({ type, subject }));
	const answers = await checked?.check({ mentions: asked }, root);
	return answers === undefined ? mentions[0]!.label : mentions[answers.indexOf("unavailable")]?.label;
}

/** `Card` with the agent's name: where it was kept back, for who sees that agent from here, by who it is. */
function named<D extends AskedData>(Card: ComponentType<EntryRendererProps<D> & { readonly agent: Shown }>) {
	function Asks(props: EntryRendererProps<D>) {
		const found = useAgent(props.session, props.entry.data.to);
		const agent = typeof found === "object" ? found : props.entry.data;
		return <Card {...props} agent={agent} />;
	}
	return (props: EntryRendererProps<D>) =>
		props.entry.data.label === "" ? <Asks {...props} /> : <Card {...props} agent={props.entry.data} />;
}

const Asked = named<AskedData>(({ entry, session, agent }) => {
	const { t } = useMessages(messages);
	const { cross, to, person, name, text } = entry.data;
	const { which } = agent;
	const AgentIcon = useAgentIcon(to, which);
	const me = useMe();
	const hold = useHeld(Crossings, { session }, OPEN);
	const step = hold.kind === "ready" ? hold.held.data.open.find((each) => each.cross === cross)?.step : undefined;
	const isMine = me?.kind === "person" && me.person === person;
	const stands = step === undefined ? undefined : t(step === "queued" ? "crossQueued" : "crossPlaced");
	const called = calledOf(agent, t);
	const asked = isMine ? t("crossYou", called) : t("crossSomebody", name, called);
	return (
		<EventCard
			action={<Way session={to} words={t("crossOpen")} />}
			data={{ "data-ultimate-asked": step ?? "over" }}
			Icon={AgentIcon}
			lead={{ text, line: firstWords(text), full: <Said text={text} /> }}
			state={stands === undefined ? asked : `${asked} · ${stands}`}
			tone="link"
		/>
	);
});

const CoordinatorTile = () => <CoordinatorSign hue={null} />;

/**
 * The sign of the agent `to` is: a coordinator's, a specialist's, the Ultimate's of its project, or the U of the one above all;
 * its room alone while that loads.
 */
function useAgentIcon(to: SessionId, which: Which): ComponentType {
	const of = useUltimateOf(to);
	const specialist = useSpecialistOf(to);
	if (which === "coordinator") return CoordinatorTile;
	if (which === "specialist")
		return specialist === "loading"
			? ultimateSignOf(specialist)
			: specialistSignOf(specialist === undefined ? undefined : specialist.is?.sign);
	if (which === "global") return ultimateSignOf(null);
	return ultimateSignOf(of === "loading" ? of : of || null);
}
const specialistSigns = new Map<Sign | undefined, ComponentType>();
/** A specialist's sign on a card, one component per sign. */
function specialistSignOf(sign: Sign | undefined): ComponentType {
	const made = specialistSigns.get(sign) ?? (() => <SpecialistSign sign={sign} />);
	specialistSigns.set(sign, made);
	return made;
}

const ENDS = {
	answered: { words: "crossAnswered", tone: "link" },
	held: { words: "crossHeld", tone: "link" },
	asks: { words: "crossAsks", tone: "warning" },
	failed: { words: "crossFailed", tone: "negative" },
	stopped: { words: "crossStopped", tone: "warning" },
	archived: { words: "crossArchived", tone: "warning" },
	gone: { words: "crossGone", tone: "warning" },
	unclear: { words: "crossUnclear", tone: "warning" },
	unsent: { words: "crossUnsent", tone: "negative" },
} as const satisfies Readonly<Record<CrossEnd, { readonly words: string; readonly tone: Tone }>>;

/** The longest answer that stands open at once. */
const OPEN_MAX = 800;

const Answered = named<AnsweredData>(({ entry, session, agent }) => {
	const { t } = useMessages(messages);
	const { cross, end, to, person, said, cut, shared } = entry.data;
	const { which } = agent;
	const AgentIcon = useAgentIcon(to, which);
	const { words, tone } = ENDS[end];
	const under = end === "asks" ? t("crossAsksWhere") : end === "held" ? t("crossHeldWhy") : cut ? t("crossCut") : "";
	const text = said === "" ? under : said;
	return (
		<EventCard
			action={end === "gone" ? null : <Way session={to} words={t("crossOpen")} />}
			always={end === "held" || (end === "answered" && said.length <= OPEN_MAX)}
			data={{ "data-ultimate-answered": end }}
			Icon={tone === "link" ? AgentIcon : undefined}
			lead={text === "" ? undefined : { text, line: firstWords(text), full: <Said text={text} /> }}
			meta={shared ? t("crossShared") : undefined}
			state={t(words, calledOf(agent, t))}
			tone={tone}
		>
			{said !== "" && under !== "" ? <p className={styles.quiet}>{under}</p> : null}
			{end === "held" ? <Bring cross={cross} person={person} session={session} /> : null}
		</EventCard>
	);
});

/** The key that shows an answer held back, for whoever asked. */
function Bring({ session, cross, person }: Pick<AnsweredData, "cross" | "person"> & { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const me = useMe();
	const hold = useHeld(Crossings, { session }, HELD);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	if (me?.kind !== "person" || me.person !== person || !held?.data.held.includes(cross)) return null;
	return (
		<>
			<div className={styles.bring}>
				<Button
					density="compact"
					hierarchy="secondary"
					onClick={() => void action.run((ctx) => held.plain.bring({ cross }, ctx))}
					pending={action.pending}
				>
					{t("crossBring")}
				</Button>
				<p className={styles.quiet}>{t("crossBringWho")}</p>
			</div>
			<ErrorLine text={action.error} />
		</>
	);
}
const HELD = ["held"] as const;

const Said = ({ text }: { readonly text: string }) => <Markdown text={text} />;

const broken = saying(messages.message("broken"));

export function crossingParts(host: FacetHost<PiRoamPrincipal>, self: FacetSelf): void {
	const open = ({ session }: { readonly session: SessionId }) =>
		({ kind: "target", target: { kind: "workspace", workspace: session } }) as const;
	const describe = ({ is }: AgentSubject) =>
		messages.message(is === "coordinator" ? "crossCoordinator" : is === "global" ? "crossToGlobal" : "crossUltimate");
	const specialist = () => messages.message("crossSpecialist");
	// `mentionType` gives each type a group of its own below all others; these stand with people and with things.
	collect(self, MentionTypes, [
		{
			type: AgentMention,
			group: "people",
			page: {
				title: messages.message("crossAgents"),
				icon: Tile,
				chip: AgentChip,
				source: Ultimates,
				open,
				describe,
			},
		},
		{
			type: SpecialistMention,
			group: "people",
			page: {
				title: messages.message("crossSpecialists"),
				icon: StarSign,
				chip: SpecialistChip,
				source: Specialists,
				describe: specialist,
			},
		},
		{
			type: CoordinatorMention,
			group: "things",
			page: { title: messages.message("crossHere"), icon: PlainSign, source: Coordinators, open, describe },
		},
		{
			type: BackMention,
			group: "own",
			page: { title: messages.message("crossBack"), icon: Return, chip: BackChip, open },
		},
	] as unknown as MentionTypeEntry[]);
	wrapPart(host, crewPlugin.id("crossing"), Composer, Crossing);
	composerPart(self, {
		slot: "below",
		part: crewPlugin.id("crossing-line"),
		component: guarded("where a message goes", Line),
	});
	entryRenderer(self, AskedEntry, guarded("a message to another agent", Asked, broken));
	entryRenderer(self, AnsweredEntry, guarded("another agent's answer", Answered, broken));
	entryRenderer(self, HeardEntry, () => null);
}
