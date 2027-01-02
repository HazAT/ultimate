// Ultimate's Home. An owner of a Pi without a model gets the choice of a provider, the plans found on the machine first;
// from then on that owner gets Ultimate to start with, everybody the projects they may open. It stands in for Pi Roam's
// own Home too, wherever that is opened.
import { Button } from "@earendil-works/elanor-react";
import {
	compareNames,
	DefaultApp,
	idOf,
	PI_WORKSPACE,
	type SessionId,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { HomeApp as PiHome } from "@earendil-works/pi-roam/v1/home";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	AddThing,
	type AppProps,
	Apps,
	ErrorLine,
	homePath,
	RowList,
	redirect,
	type Target,
	useAction,
	useComponent,
	useHeld,
	useLinks,
	useLocate,
	useMe,
	useMessages,
	useRegistry,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { GlobalThingsOf, ProviderChoice } from "@earendil-works/pi-roam/v1/web/home";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { GlobalKind, StandingKind } from "../agent/contract.ts";
import { type ProjectLook, ProjectSign, useProjectLooks, Wordmark } from "../branches/contract.web.ts";
import { FunctionsKind } from "../functions/contract.ts";
import { Guard } from "../shared/guard.tsx";
import { UltimateMark } from "../shared/mark.tsx";
import { HomeApp, SetupNow } from "./contract.ts";
import styles from "./home.module.css";
import mark from "./mark.svg?url";
import { messages } from "./messages.ts";
import { NewProjectForm } from "./new-project.tsx";
import { Plans } from "./plans.tsx";

const PLACE = ["info", "children"] as const;

export function Home({ path, focus }: AppProps) {
	const place = path.at(-1)?.workspace;
	const target = focus ?? (place === undefined ? undefined : at(place));
	if (target === undefined) return <AtHome />;
	return <Onward target={target} />;
}

/** Whether what opens in Home next was opened from it. Of a page just loaded nobody knows: it was. */
let fromHome = true;

/** Home shows no place. A link opened from it goes on there; Switch app names the place one was at, and means Home. */
function Onward({ target }: { readonly target: Target }) {
	const [isLink] = useState(fromHome);
	useLayoutEffect(() => {
		if (!isLink) redirect(homePath([], HomeApp));
	}, [isLink]);
	if (!isLink) return null;
	return target.kind === "workspace" ? <ToProject project={target.workspace} /> : <ToCoding target={target} />;
}

const APP = ["app"] as const;

/**
 * Leads whoever is at Pi Roam's own Home here, before it is drawn: as the Pi's Start app, from Switch app, an older link,
 * the end of the tour. Pi Roam lets no plugin replace another's app.
 */
export function InPlaceOfPiHome() {
	const route = useRoute();
	const start = useHeld(DefaultApp, {}, APP);
	const isAtHome = route.kind === "home";
	const at = isAtHome ? start.kind === "ready" && start.held.data.app : undefined;
	const named = route.kind === "unknown" ? undefined : isAtHome ? route.app : route.face;
	const app = named?.kind === "app" ? named.app : at;
	const isPiHome = app === PiHome;
	// An address on its way: where it leads is said by the next one.
	const isOnTheWay = !isAtHome && (app === HomeApp || (route.kind === "at" && route.from === HomeApp));
	useLayoutEffect(() => {
		if (isPiHome) redirect(homePath([], HomeApp));
		else if (!isOnTheWay) fromHome = app === HomeApp;
	}, [isPiHome, isOnTheWay, app]);
	return null;
}

/** Pi Roam's own Home, under a name of its own: by its own one leads here. */
export function PiRoamHome(props: AppProps) {
	const apps = useRegistry(Apps);
	const Own = apps?.byId.get(PiHome)?.value.component;
	if (apps === undefined) return null;
	return Own === undefined ? <AtHome /> : <Own {...props} />;
}

/** A project, as one just made, goes on to its @ultimate, else to the Coding app. */
function ToProject({ project }: { readonly project: WorkspaceId }) {
	const links = useLinks();
	const session = useUltimateOf(project);
	const late = useLate(PATIENCE.project);
	useLayoutEffect(() => {
		if (session !== null) links.replace(at(session), DEFAULT);
	}, [links, session]);
	return late ? <ToCoding target={at(project)} /> : null;
}

/** How long the setup may take, in ms: a project somebody else made gets no @ultimate, an Ultimate somebody removed stays away. */
const PATIENCE = { project: 3_000, ultimate: 10_000 };
function useLate(patience: number): boolean {
	const [late, setLate] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setLate(true), patience);
		return () => clearTimeout(timer);
	}, [patience]);
	return late;
}

function ToCoding({ target }: { readonly target: Target }) {
	const links = useLinks();
	useLayoutEffect(() => {
		links.replace(target, { kind: "app", app: CodingApp });
	}, [links, target]);
	return null;
}

function AtHome() {
	const me = useMe();
	const hold = useWorkspace(PI_WORKSPACE, PLACE);
	if (me?.kind !== "person" || hold.kind === "loading") return null;
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	const isOwner = me.owner && data !== undefined;
	return (
		<main className={styles.home} data-ultimate-home="">
			{isOwner ? <OwnersHome name={me.name} pi={data.info.workspace} projects={data.children.rows} /> : null}
			{isOwner ? null : (
				<Ready name={me.name}>
					<Projects none rows={data?.children.rows ?? []} />
				</Ready>
			)}
		</main>
	);
}

type Rows = readonly {
	readonly workspace: WorkspaceId;
	readonly kind: string;
	readonly name: string;
}[];

function OwnersHome({
	name,
	pi,
	projects,
}: {
	readonly name: string;
	readonly pi: WorkspaceId;
	readonly projects: Rows;
}) {
	const offered = useSessionModels(pi, "new");
	if (offered.kind === "loading") return null;
	// Where they can't be listed, nothing can be chosen here either.
	return offered.kind === "ready" && offered.rows.length === 0 ? (
		<First pi={pi} />
	) : (
		<Ready name={name}>
			{offered.kind === "ready" && offered.rows.every(({ models }) => models.length === 0) ? (
				<NoModels pi={pi} rows={offered.rows} />
			) : (
				<Start pi={pi} />
			)}
			<Projects pi={pi} rows={projects} />
			<Model pi={pi} />
			<Guard fallback={null} what="the functions' model on Home">
				<Small pi={pi} />
			</Guard>
			<Rest pi={pi} />
		</Ready>
	);
}

/** The mark and the words of a Pi where nothing can answer yet: the plans found here first, then the other providers. */
function First({ pi }: { readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const Things = useComponent(GlobalThingsOf);
	const Choice = useComponent(ProviderChoice);
	return (
		<>
			<Hero title="Ultimate" />
			<div className={styles.first}>
				<Guard fallback={null} what="the plans found on this machine">
					<Plans pi={pi} />
				</Guard>
				<section aria-labelledby="ultimate-provider" className={styles.section}>
					<h2 id="ultimate-provider">{t("orProvider")}</h2>
					{Things === undefined || Choice === undefined ? null : (
						<Things pi={pi}>
							{(things) =>
								things.kind === "ready" ? (
									<Choice models={undefined} onSignedIn={nothing} pi={pi} radius={things.radius} />
								) : null
							}
						</Things>
					)}
				</section>
				<p className={styles.quiet}>{t("first")}</p>
			</div>
		</>
	);
}
/** The provider made is what turns the page. */
const nothing = () => {};

function Ready({ name, children }: { readonly name: string; readonly children: ReactNode }) {
	const { t } = useMessages(messages);
	return (
		<>
			<Hero title={t("welcome", name)} />
			{children}
		</>
	);
}

function Hero({ title }: { readonly title: string }) {
	const { t } = useMessages(messages);
	return (
		<header className={styles.hero}>
			<img alt="" className={styles.mark} src={mark} />
			<h1>{title}</h1>
			<p>{t("tagline")}</p>
		</header>
	);
}

type TileProps = {
	readonly name: string;
	readonly title: ReactNode;
	readonly line: string;
	readonly sign?: ReactNode;
	/** Left out: not ready to be pressed. */
	readonly onPress?: (() => void) | undefined;
};

function Tile({ name, title, line, sign, onPress }: TileProps) {
	return (
		<button
			className={styles.tile}
			data-tile={name}
			data-ultimate-key=""
			disabled={onPress === undefined}
			onClick={onPress}
			type="button"
		>
			{sign === undefined ? null : (
				<span aria-hidden className={styles.sign}>
					{sign}
				</span>
			)}
			<span className={styles.title}>{title}</span>
			<span className={styles.quiet}>{line}</span>
		</button>
	);
}

const SESSION = ["session"] as const;

/** The way to start: the chat of the one above all projects. Where there is none, the way to make it. */
function Start({ pi }: { readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const list = useThings(pi, { kind: GlobalKind });
	const row = list.kind === "ready" ? list.rows.at(-1) : undefined;
	const thing = row && idOf(GlobalKind, row);
	const hold = useThing(GlobalKind, pi, thing, SESSION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const session = held?.data.session ?? null;
	const located = useLocate(session === null ? undefined : at(session));
	const opening = useAction(held);
	const [making, setMaking] = useState(false);
	const late = useLate(PATIENCE.ultimate);
	const isMissing = list.kind === "ready" && row === undefined && late;
	const use = held?.can.use;
	const press = () => {
		if (isMissing) return setMaking(true);
		// An archived one can't be opened: its own page says so, and brings it back.
		if (session !== null)
			return links.open(
				located.kind === "unavailable" ? { kind: "thing", workspace: pi, thing: thing! } : at(session),
				DEFAULT,
			);
		void opening.run(async (ctx) => links.open(at((await use!.open({}, ctx)).session), DEFAULT));
	};
	const isReady = isMissing || (session === null ? use !== undefined && !opening.pending : located.kind !== "loading");
	return (
		<div className={styles.section}>
			<Tile
				line={t(isMissing ? "makeUltimateLine" : isReady ? "ultimateLine" : "gettingReady")}
				name="ultimate"
				onPress={isReady ? press : undefined}
				sign={<UltimateMark />}
				title={<Wordmark />}
			/>
			<ErrorLine text={opening.error} />
			{making ? (
				<AddThing
					onAdded={() => setMaking(false)}
					onClose={() => setMaking(false)}
					start={{ kind: GlobalKind.name }}
					workspace={pi}
				/>
			) : null}
		</div>
	);
}

/** Providers that offer no model yet, as a compatible endpoint until somebody adds one: nothing can start. */
function NoModels({ pi, rows }: { readonly pi: WorkspaceId; readonly rows: readonly ProviderRows[] }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	return (
		<section className={styles.card} data-ultimate-no-models="">
			{rows.map(({ provider, name }) => (
				<div className={styles.line} key={provider}>
					<p>{t("noModels", name)}</p>
					<Button
						hierarchy="secondary"
						onClick={() =>
							links.open(
								{ kind: "thing", workspace: pi, thing: provider as unknown as ThingId },
								{ kind: "settings" },
							)
						}
					>
						{t("models")}
					</Button>
				</div>
			))}
		</section>
	);
}

const at = (workspace: WorkspaceId | SessionId) => ({ kind: "workspace", workspace }) as const;
const DEFAULT = { kind: "default" } as const;

/** The projects among `rows`; with `pi`, also a new one, for who may make it. */
function Projects({
	rows,
	pi,
	none = false,
}: {
	readonly rows: Rows;
	readonly pi?: WorkspaceId;
	readonly none?: boolean;
}) {
	const { t } = useMessages(messages);
	const projects = useMemo(() => rows.filter(({ kind }) => kind === Project.name).toSorted(compareNames), [rows]);
	const looks = useProjectLooks(useMemo(() => projects.map(({ workspace }) => workspace), [projects]));
	if (projects.length === 0 && none) return <p className={styles.quiet}>{t("noProjects")}</p>;
	return (
		<section aria-labelledby="ultimate-projects" className={styles.section}>
			<h2 id="ultimate-projects">{t("projects")}</h2>
			<div className={styles.tiles}>
				{projects.map(({ workspace, name }) => (
					<ProjectTile key={workspace} look={looks.get(workspace)} name={name} project={workspace} />
				))}
				{pi === undefined ? null : <NewProject pi={pi} />}
			</div>
		</section>
	);
}

/** The session of `project`'s @ultimate; `null`: none, or not known yet. */
function useUltimateOf(project: WorkspaceId): SessionId | null {
	const list = useThings(project, { kind: StandingKind });
	const row = list.kind === "ready" ? list.rows.at(-1) : undefined;
	const hold = useThing(StandingKind, project, row && idOf(StandingKind, row), SESSION);
	return hold.kind === "ready" ? hold.held.data.session : null;
}

type ProjectTileProps = {
	readonly project: WorkspaceId;
	readonly name: string;
	/** None without an @ultimate. */
	readonly look: ProjectLook | undefined;
};

function ProjectTile({ project, name, look }: ProjectTileProps) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const session = useUltimateOf(project);
	return (
		<Tile
			line={t(session === null ? "projectPlain" : "projectLine")}
			name="project"
			onPress={() => links.open(at(session ?? project), DEFAULT)}
			sign={look && <ProjectSign look={look} name={name} />}
			title={name}
		/>
	);
}

function NewProject({ pi }: { readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const [adding, setAdding] = useState(false);
	return (
		<>
			<Tile
				line={t("newProjectLine")}
				name="new-project"
				onPress={() => setAdding(true)}
				sign={<AddIcon />}
				title={t("newProject")}
			/>
			{adding ? <NewProjectForm onClose={() => setAdding(false)} pi={pi} /> : null}
		</>
	);
}

const DEFAULTS = ["defaults"] as const;
const CHOSEN = ["chosen"] as const;

/** The model of new sessions, and a way to change it here. */
function Model({ pi }: { readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const [changing, setChanging] = useState(false);
	const list = useThings(pi, { kind: SessionDefaultsKind });
	const row = list.kind === "ready" ? list.rows.at(-1) : undefined;
	const hold = useThing(SessionDefaultsKind, pi, row && idOf(SessionDefaultsKind, row), DEFAULTS);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const now = useHeld(SetupNow, {}, CHOSEN);
	const chosen = now.kind === "ready" ? now.held.data.chosen : null;
	const offered = useSessionModels(pi, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const action = useAction(held);
	const model = held?.data.defaults.model;
	if (!held || !model) return null;
	const info = models
		?.find(({ provider }) => provider === model.provider)
		?.models.find((each) => each.model === model.model);
	const isInstead = chosen?.instead && chosen.provider === model.provider && chosen.model === model.model;
	const edit = held.can.edit;
	return (
		<section className={styles.section} data-ultimate-model="">
			<div className={styles.line}>
				<p className={styles.quiet}>
					{t("model", info?.name ?? model.model)} {isInstead ? t("instead") : null}
				</p>
				{edit === undefined ? null : (
					<Button hierarchy="tertiary" onClick={() => setChanging(!changing)}>
						{t(changing ? "done" : "change")}
					</Button>
				)}
			</div>
			{changing && edit !== undefined ? (
				<RowList>
					<ModelPicker
						models={models}
						onChange={(next) => void action.overlap((ctx) => edit.setFields({ model: next }, ctx))}
						value={model}
						variant="rows"
					/>
				</RowList>
			) : null}
			<ErrorLine text={action.error} />
		</section>
	);
}

const SETTINGS = ["settings"] as const;
const SMALL = ["small"] as const;

/** What the setup chose for Ultimate's functions, as long as it stands: who gets what, and the way to change it. */
function Small({ pi }: { readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const list = useThings(pi, { kind: FunctionsKind });
	const row = list.kind === "ready" ? list.rows.at(-1) : undefined;
	const thing = row && idOf(FunctionsKind, row);
	const hold = useThing(FunctionsKind, pi, thing, SETTINGS);
	const now = useHeld(SetupNow, {}, SMALL);
	const offered = useSessionModels(pi, "new");
	if (thing === undefined || row?.hidden || hold.kind !== "ready" || now.kind !== "ready" || offered.kind !== "ready")
		return null;
	const { small } = now.held.data;
	const { model } = hold.held.data.settings;
	const isNone = small === "none" && model === null;
	const isOurs =
		small !== null && small !== "none" && small.provider === model?.provider && small.model === model.model;
	if (!isNone && !isOurs) return null;
	const provider = offered.rows.find((each) => each.provider === model?.provider);
	const name = provider?.models.find((each) => each.model === model?.model)?.name ?? model?.model ?? "";
	return (
		<section className={styles.section} data-ultimate-small="">
			<div className={styles.line}>
				<p className={styles.quiet}>{isNone ? t("smallNone") : t("small", name, provider?.name ?? "")}</p>
				<Button
					hierarchy="tertiary"
					onClick={() => links.open({ kind: "thing", workspace: pi, thing }, { kind: "settings" })}
				>
					{t(isNone ? "choose" : "change")}
				</Button>
			</div>
		</section>
	);
}

/** The way to all else an owner sets for the whole Pi. */
function Rest({ pi }: { readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	return (
		<div className={styles.line} data-ultimate-rest="">
			<p className={styles.quiet}>{t("rest")}</p>
			<Button hierarchy="tertiary" onClick={() => links.open(at(pi), { kind: "settings" })}>
				{t("settings")}
			</Button>
		</div>
	);
}
