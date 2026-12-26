// Ultimate's Home. An owner of a Pi without a model gets the choice of a provider, Claude Code first where it is on the
// machine; everybody else, and that owner from then on, the tiles: Ultimate, the projects they may open, the tour.
import { Button } from "@earendil-works/elanor-react";
import { compareNames, idOf, PI_WORKSPACE, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	type AppProps,
	ErrorLine,
	homePath,
	navigate,
	RowList,
	type Target,
	useAction,
	useComponent,
	useHeld,
	useLinks,
	useMe,
	useMessages,
	useRegistry,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { GlobalThingsOf, HomeParts, type HomeTile, ProviderChoice } from "@earendil-works/pi-roam/v1/web/home";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { GlobalKind, StandingKind } from "../agent/contract.ts";
import { type ProjectLook, ProjectSign, useProjectLooks, Wordmark } from "../branches/contract.web.ts";
import { FunctionsKind } from "../functions/contract.ts";
import { Guard } from "../shared/guard.tsx";
import { ClaudeCard } from "./claude-card.tsx";
import { SetupNow } from "./contract.ts";
import styles from "./home.module.css";
import mark from "./mark.svg?url";
import { messages } from "./messages.ts";
import { NewProjectForm } from "./new-project.tsx";

const PLACE = ["info", "children"] as const;

export function Home({ path, focus }: AppProps) {
	const place = path.at(-1)?.workspace;
	const target = focus ?? (place === undefined ? undefined : at(place));
	if (target === undefined) return <AtHome />;
	return target.kind === "workspace" ? <ToProject project={target.workspace} /> : <ToCoding target={target} />;
}

/** Home shows no place. One opened from it, as a project just made, goes on to its @ultimate, else to the Coding app. */
function ToProject({ project }: { readonly project: WorkspaceId }) {
	const links = useLinks();
	const session = useUltimateOf(project);
	const [late, setLate] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setLate(true), PATIENCE);
		return () => clearTimeout(timer);
	}, []);
	useLayoutEffect(() => {
		if (session !== null) links.replace(at(session), DEFAULT);
	}, [links, session]);
	return late ? <ToCoding target={at(project)} /> : null;
}
/** How long a new project may take to get its @ultimate, in ms: one that somebody else made gets none. */
const PATIENCE = 3_000;

function ToCoding({ target }: { readonly target: Target }) {
	const links = useLinks();
	useLayoutEffect(() => links.replace(target, { kind: "app", app: CodingApp }), [links, target]);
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
			<div className={styles.tiles}>
				<UltimateTile pi={pi} />
				<CodingTile />
				<Guard fallback={null} what="the tour's tile on Home">
					<OthersTile />
				</Guard>
			</div>
			<Projects pi={pi} rows={projects} />
			<Model pi={pi} />
			<Guard fallback={null} what="the functions' model on Home">
				<Small pi={pi} />
			</Guard>
		</Ready>
	);
}

/** The mark and the words of a Pi where nothing can answer yet, and the choice. */
function First({ pi }: { readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const Things = useComponent(GlobalThingsOf);
	const Choice = useComponent(ProviderChoice);
	const [offersClaude, setOffersClaude] = useState(false);
	return (
		<>
			<header className={styles.hero}>
				<img alt="" className={styles.mark} src={mark} />
				<h1>Ultimate</h1>
				<p>{t("tagline")}</p>
			</header>
			<div className={styles.first}>
				<p className={styles.quiet}>{t("first")}</p>
				<Guard fallback={null} what="the offer of Claude Code">
					<ClaudeCard onOffer={setOffersClaude} pi={pi} />
				</Guard>
				<section aria-labelledby="ultimate-provider" className={styles.section}>
					<h2 id="ultimate-provider">{t(offersClaude ? "orProvider" : "pickProvider")}</h2>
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
			<header className={styles.welcome}>
				<img alt="" className={styles.mark} src={mark} />
				<h1>{t("welcome", name)}</h1>
			</header>
			{children}
		</>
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

/** The one above all projects; "getting ready" for the moment the setup takes. */
function UltimateTile({ pi }: { readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const list = useThings(pi, { kind: GlobalKind });
	const row = list.kind === "ready" ? list.rows.at(-1) : undefined;
	const hold = useThing(GlobalKind, pi, row && idOf(GlobalKind, row), SESSION);
	const session = hold.kind === "ready" ? hold.held.data.session : null;
	return (
		<Tile
			line={t(session === null ? "gettingReady" : "ultimateLine")}
			name="ultimate"
			onPress={session === null ? undefined : () => links.open(at(session), DEFAULT)}
			sign="U"
			title={<Wordmark />}
		/>
	);
}

const at = (workspace: WorkspaceId | SessionId) => ({ kind: "workspace", workspace }) as const;
const DEFAULT = { kind: "default" } as const;

function CodingTile() {
	const { t } = useMessages(messages);
	const open = () => navigate(homePath([], CodingApp));
	return <Tile line={t("codingLine")} name="coding" onPress={open} sign="›_" title={t("coding")} />;
}

/** What other plugins put on Pi Roam's Home: its tour. */
function OthersTile() {
	const { t } = useMessages(messages);
	const parts = useRegistry(HomeParts);
	const Way = useMemo(
		() => [...(parts?.values() ?? [])].find(({ value }) => value.slot === "tile")?.value.component,
		[parts],
	);
	const [tile, setTile] = useState<HomeTile | null>(null);
	if (Way === undefined) return null;
	return (
		<>
			<Way onTile={setTile} />
			{tile === null ? null : (
				<Tile line={t("tourLine")} name="tour" onPress={() => navigate(tile.path)} sign="?" title={tile.title} />
			)}
		</>
	);
}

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
