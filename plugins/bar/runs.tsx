// What this Pi runs, for its owners, and what is newer. In the bar Pi Roam's sign and version and Ultimate's, grey until
// something newer is offered, then in their own colours with ↑. A press shows both, what came since, and hands the update to
// Ultimate above all projects: its chat opens with the request in the box, and the owner sends it.
import { Button, Checkbox, CopyButton } from "@earendil-works/elanor-react";
import { idOf, NO_TIME, PI_WORKSPACE, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useNarrowViewport,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useContext, useEffect, useState } from "react";
import { GlobalKind } from "../agent/contract.ts";
import { useHandOver } from "../ask/contract.web.ts";
import { UltimateMark } from "../shared/mark.tsx";
import { useNow } from "../shared/now.ts";
import styles from "./bar.module.css";
import {
	type Code,
	type Commit,
	type PluginSource,
	type RoamNews,
	Runs,
	type Told,
	type UltimateNews,
	type Update,
	Versions,
} from "./contract.ts";
import { CloseDetail, Item } from "./item.tsx";
import { ago } from "./limits.tsx";
import { messages } from "./messages.ts";

const RUNS = ["runs"] as const;
const VERSIONS = ["checkedAt", "failed", "roam", "ultimate", "update"] as const;
type VersionsHeld = Extract<ReturnType<typeof useHeld<typeof Versions, typeof VERSIONS>>, { kind: "ready" }>["held"];
type Known = VersionsHeld["data"];

const HOUR = 60 * 60_000;
/** How long the end of an update stays in the dialog. */
const ENDED = 24 * HOUR;
/** An update that wrote nothing for so long was cut off. */
const CUT = HOUR;
/** Titles named one by one. */
const TITLES = 3;

const short = (id: string) => id.slice(0, 7);
/** As its makers name it: a release's number, or a commit of `main`. */
function nameOf({ version, main, commit, tag, after }: Code): string {
	if (commit === null) return version;
	if (tag !== "" && after === 0) return tag.replace(/^v/, "");
	return `${main ? "main " : ""}${short(commit.id)}`;
}
/** Empty: not known. */
const versionOf = ({ commit, madeOf, version }: PluginSource) => version || short(madeOf || (commit?.id ?? ""));
/** A build's number is its commit's minute in UTC. */
const builtAt = (build: string) => {
	const [, y, mo, d, h, mi] = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(build) ?? [];
	return y === undefined ? NO_TIME : Date.UTC(+y, +mo! - 1, +d!, +h!, +mi!);
};

/** With a sign that patches are on top. `git`: of a checkout, whose version alone would pass for the release. */
function useName() {
	const { t } = useMessages(messages);
	return (code: Code, git = false) =>
		git && code.commit === null ? t("unknown") : `${nameOf(code)}${code.patched ? ` ${t("patched")}` : ""}`;
}

/** What is newer, as far as it is of what runs now: a check from before a restart is of what ran then. */
type News = {
	readonly roam: RoamNews | null;
	readonly ultimate: UltimateNews | null;
	readonly roamNewer: boolean;
	/** A build of pi.dev's newer than any release of Ultimate has patches for. */
	readonly waits: boolean;
	readonly roamOffered: boolean;
	readonly ultimateOffered: boolean;
	/** An update that runs now. */
	readonly running: Update | null;
	/** One that ended in the last day, or was cut off. */
	readonly ended: Update | null;
};

function newsOf(runs: Told, ours: PluginSource | undefined, known: Known | undefined, now: number): News {
	const { now: code } = runs.roam;
	const told = known?.roam ?? null;
	const roam =
		told === null ||
		(told.kind === "build" && told.build !== code.build) ||
		(told.kind === "checkout" && told.running !== null && code.commit !== null && told.running.id !== code.commit.id)
			? null
			: told;
	const toldUltimate = known?.ultimate ?? null;
	const mine = ours === undefined ? "" : versionOf(ours);
	const ultimate =
		toldUltimate?.kind === "release" &&
		mine !== "" &&
		!toldUltimate.version.startsWith(mine) &&
		!mine.startsWith(toldUltimate.version)
			? null
			: toldUltimate;
	const roamNewer =
		roam !== null &&
		roam.kind !== "other" &&
		roam.newest !== null &&
		roam.count !== 0 &&
		roam.newest.id !== roam.running?.id;
	const waits =
		roamNewer &&
		roam?.kind === "build" &&
		ultimate?.kind === "release" &&
		!ultimate.builds.includes(roam.newestBuild);
	const update = known?.update ?? null;
	// An hour without a word is cut off too, should the server not see its process.
	const isRunning = update !== null && update.outcome === "" && now - update.at < CUT;
	return {
		roam,
		ultimate,
		roamNewer,
		waits,
		roamOffered: roamNewer && !waits,
		ultimateOffered: ultimate?.kind === "release" && ultimate.behind,
		running: isRunning ? update : null,
		ended:
			update !== null && !isRunning && (["", "cut"].includes(update.outcome) || now - update.at < ENDED)
				? update
				: null,
	};
}

/** What both the bar and its dialog need; `undefined` to whoever is no owner. */
function useVersions() {
	const now = useNow();
	const runsHold = useHeld(Runs, {}, RUNS);
	const versionsHold = useHeld(Versions, {}, VERSIONS);
	// Refused to whoever is no owner.
	if (runsHold.kind !== "ready") return undefined;
	const { runs } = runsHold.held.data;
	if (runs === null) return undefined;
	const versions = versionsHold.kind === "ready" ? versionsHold.held : undefined;
	const ours = runs.sources.find(({ ultimate }) => ultimate);
	return { runsHeld: runsHold.held, versions, runs, ours, news: newsOf(runs, ours, versions?.data, now), now };
}
type State = NonNullable<ReturnType<typeof useVersions>>;

export function Running() {
	const { t } = useMessages(messages);
	const state = useVersions();
	if (state === undefined) return null;
	return (
		<Item detail={<Details state={state} />} name={t("runsName")}>
			<Signs state={state} />
		</Item>
	);
}

/** On a phone only what is newer, or an update that runs, stands in the bar, as its signs; all else is behind ⋯. */
export function RunningPhone() {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const state = useVersions();
	if (!narrow || state === undefined) return null;
	const { news } = state;
	if (news.running === null && !news.roamOffered && !news.ultimateOffered) return null;
	return (
		<Item detail={<Details state={state} />} name={t("runsName")}>
			<Signs narrow state={state} />
		</Item>
	);
}

function Signs({ state, narrow = false }: { readonly state: State; readonly narrow?: boolean }) {
	const { t } = useMessages(messages);
	const told = useName();
	const { runs, ours, news } = state;
	const { git, now, next } = runs.roam;
	if (news.running !== null)
		return (
			<span className={styles.part} data-on="">
				<span className={styles.square} />
				<PiSign on />
				<USign on />
				<span>{t("updating")}</span>
			</span>
		);
	const roamTitle = [`Pi Roam ${told(now, git)}`, ...(next === null ? [] : [told(next)])].join(" → ");
	const ultimateTitle =
		ours === undefined
			? ""
			: `Ultimate ${versionOf(ours) || t("unknown")}${ours.edited ? ` ${t("edited")}` : ""}${ours.next === null ? "" : ` → ${short(ours.next.id)}`}`;
	const up = (on: boolean) => (on ? <span className={styles.up}>↑</span> : null);
	return (
		<>
			{narrow && !news.roamOffered ? null : (
				<span
					className={styles.part}
					data-on={news.roamOffered || undefined}
					title={news.roamOffered ? `${roamTitle}, ${t("newer")}` : roamTitle}
				>
					<PiSign on={news.roamOffered} />
					{narrow ? null : (
						<span>
							{git && now.commit === null ? "?" : nameOf(now).replace("main ", "")}
							{next === null ? "" : " →"}
						</span>
					)}
					{up(news.roamOffered)}
				</span>
			)}
			{ours === undefined || (narrow && !news.ultimateOffered) ? null : (
				<span
					className={styles.part}
					data-on={news.ultimateOffered || undefined}
					title={news.ultimateOffered ? `${ultimateTitle}, ${t("newer")}` : ultimateTitle}
				>
					<USign on={news.ultimateOffered} />
					{narrow ? null : (
						<span>
							{versionOf(ours) || "?"}
							{ours.next === null ? "" : " →"}
						</span>
					)}
					{up(news.ultimateOffered)}
				</span>
			)}
		</>
	);
}

/** Pi Roam's π, its cells in the text's colour until something newer is offered. Drawn here: `shell/brand.css` puts
 * Ultimate's mark over every `PiMark` of the page, which it knows by its cells' colours. */
export function PiSign({ on }: { readonly on: boolean }) {
	return (
		<svg
			aria-hidden="true"
			className={styles.pi}
			data-on={on || undefined}
			height={12}
			shapeRendering="crispEdges"
			viewBox="0 0 4 4"
			width={12}
		>
			<rect className={styles.coral} height={1} width={3} x={0} y={0} />
			<rect className={styles.coral} height={1} width={1} x={2} y={1} />
			<rect className={styles.blue} height={3} width={1} x={0} y={1} />
			<rect className={styles.blue} height={1} width={1} x={1} y={2} />
			<rect className={styles.yellow} height={2} width={1} x={3} y={2} />
		</svg>
	);
}

/** Ultimate's mark, grey until something newer is offered. */
export function USign({ on }: { readonly on: boolean }) {
	return (
		<span aria-hidden="true" className={styles.u} data-on={on || undefined}>
			<UltimateMark quiet={!on} />
		</span>
	);
}

/** "since" of an update that runs: the first time this page saw it, as its journal tells only its last step's. */
const began = new Map<string, number>();
const sinceOf = ({ from, to, at }: Update) => {
	const key = [from.build, from.commit, to.build, to.commit].join(" ");
	const first = Math.min(began.get(key) ?? at, at);
	began.set(key, first);
	return first;
};

const SESSION = ["session"] as const;
const INFO = ["info"] as const;
/** The chat of Ultimate above all projects; `undefined` while it loads, or where there is none. */
function useGlobalSession(): SessionId | undefined {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	// Held at Pi's own id: the shorthand answers nothing.
	const at = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const list = useThings(PI_WORKSPACE, { kind: GlobalKind });
	const row = list.kind === "ready" ? list.rows.at(-1) : undefined;
	const held = useThing(GlobalKind, row?.from ?? at ?? PI_WORKSPACE, at && row && idOf(GlobalKind, row), SESSION);
	return held.kind === "ready" ? (held.held.data.session ?? undefined) : undefined;
}

function Details({ state }: { readonly state: State }) {
	const { t, locale } = useMessages(messages);
	const told = useName();
	const { runsHeld, versions, runs, ours, news, now: time } = state;
	const looking = useAction(runsHeld);
	const checking = useAction(versions);
	// The folders may have changed since the last load.
	useEffect(() => void looking.overlap((ctx) => runsHeld.plain.look({}, ctx)), [runsHeld, looking.overlap]);
	const [ticks, setTicks] = useState({ roam: true, ultimate: true });
	const global = useGlobalSession();
	const handOver = useHandOver();
	const links = useLinks();
	const close = useContext(CloseDetail);
	const { git, now, next, uncommitted } = runs.roam;
	const { roam, ultimate, running, ended } = news;
	const others = runs.sources.filter((source) => source !== ours).toSorted((a, b) => (a.name < b.name ? -1 : 1));
	const open = (session: SessionId) => {
		links.open({ kind: "workspace", workspace: session });
		close();
	};
	const toRoam = news.roamOffered && ticks.roam && running === null;
	const toUltimate = news.ultimateOffered && ticks.ultimate && running === null;
	const words = [
		toRoam && roam?.kind === "checkout" && roam.newest !== null ? t("askSwitch", short(roam.newest.id)) : "",
		(toRoam && roam?.kind === "build") || toUltimate
			? t(
					"askUpdate",
					toRoam && roam?.kind === "build" ? roam.newestBuild : "",
					toUltimate ? (ultimate?.newest ?? "") : "",
				)
			: "",
	]
		.filter((each) => each !== "")
		.join(" ");
	const known = versions?.data;

	const roamRuns = git
		? now.commit === null
			? [t("unknown")]
			: [
					now.main ? t("main") : "",
					t("date", now.commit.at),
					now.patchCount > 0 ? t("patchesOn", now.patchCount) : "",
				]
		: now.build !== ""
			? [
					t("buildOf", now.build),
					t("date", roam?.running?.at ?? builtAt(now.build)),
					now.patched ? t("patched") : "",
				]
			: [now.version || t("unknown")];
	const roamNewest =
		!news.roamNewer || roam === null || roam.newest === null
			? null
			: [
					roam.kind === "build" ? t("buildOf", roam.newestBuild) : t("main"),
					t("date", roam.newest.at),
					t("commitsNewer", roam.count),
				];
	const roamHead =
		(git && now.commit === null ? "?" : nameOf(now).replace("main ", "")) +
		(roamNewest === null || roam?.newest == null
			? ""
			: ` → ${roam.kind === "build" ? roam.newestBuild : short(roam.newest.id)}`);
	const shownRoam = news.roamNewer ? (roam?.newer ?? []).slice(0, TITLES) : [];

	return (
		<div className={styles.dialog} data-bar-runs="">
			{running === null ? null : (
				<div className={styles.strip} data-bar-update="running">
					<div className={styles.head}>
						<span className={styles.square} />
						<span className={styles.bright}>{t("updatingSince", sinceOf(running))}</span>
					</div>
					<div className={styles.wrote}>{t("updatingWho")}</div>
					{global === undefined ? null : (
						<button className={styles.link} onClick={() => open(global)} type="button">
							{t("openChat")}
						</button>
					)}
				</div>
			)}
			{ended === null ? null : (
				<div className={styles.strip} data-bar-update={ended.outcome || "cut"}>
					<div className={styles.head}>
						<span className={styles.bright}>
							{ended.outcome === "" || ended.outcome === "cut"
								? t("cutOff", ended.step)
								: ended.outcome === "back"
									? t("wentBack", ended.at)
									: ended.outcome === "failed"
										? t("failed", ended.at)
										: t("updated", ended.at)}
						</span>
					</div>
					{ended.summary === "" ? null : <div className={styles.wrote}>{ended.summary}</div>}
					{ended.outcome === "updated" ? (
						<div>
							{t("wayBack")} <code>ultimate back</code>
						</div>
					) : null}
					{global === undefined ? null : (
						<button className={styles.link} onClick={() => open(global)} type="button">
							{t("openChat")}
						</button>
					)}
				</div>
			)}
			<Section
				head={roamHead}
				name="Pi Roam"
				newest={roamNewest}
				on={news.roamOffered}
				runs={roamRuns}
				sign={<PiSign on={news.roamOffered} />}
				tick={
					news.roamOffered && running === null ? (
						<Tick
							checked={ticks.roam}
							label={t("tickRoam")}
							onChange={(on) => setTicks((was) => ({ ...was, roam: on }))}
						/>
					) : null
				}
				titles={shownRoam.map(({ title }) => title)}
				more={news.roamNewer && roam !== null ? Math.max(0, roam.count - shownRoam.length) : 0}
			>
				{news.waits ? <div className={styles.wrote}>{t("waitsForUltimate")}</div> : null}
				{git && now.commit === null ? <div>{t("unknownRoam", now.version)}</div> : null}
				{next === null ? null : <div>{t("waitsRestart", told(next))}</div>}
				{uncommitted === 0 ? null : <div>{t("uncommitted", uncommitted)}</div>}
			</Section>
			{ours === undefined ? null : <UltimateSection news={news} ours={ours} ticks={ticks} setTicks={setTicks} />}
			{others.map((source) => (
				<Section
					head={versionOf(source) || t("unknown")}
					key={source.name}
					name={source.name}
					runs={source.commit === null ? [] : [t("date", source.commit.at), short(source.commit.id)]}
				>
					<Notes source={source} />
				</Section>
			))}
			<div className={styles.checked}>
				<span>
					{checking.pending
						? t("checking")
						: known === undefined || known.checkedAt === NO_TIME
							? t("notChecked")
							: `${t("checked", ago(time - known.checkedAt, locale))}${known.failed === "" ? "" : ` · ${t("checkFailed")}`}`}
				</span>
				{versions === undefined ? null : (
					<Button
						density="compact"
						disabled={checking.pending}
						hierarchy="secondary"
						onClick={() => void checking.run((ctx) => versions.plain.check({}, ctx))}
					>
						{t("checkNow")}
					</Button>
				)}
			</div>
			{running === null && (news.roamOffered || news.ultimateOffered) ? (
				<div className={styles.go}>
					<Button
						disabled={words === "" || global === undefined}
						hierarchy="primary"
						onClick={() => {
							if (global === undefined) return;
							handOver({ session: global, text: words });
							// So that the box with the words shows.
							close();
						}}
					>
						{t("handOver")}
					</Button>
					<span className={styles.wrote}>{global === undefined ? t("noGlobal") : t("handOverNote")}</span>
				</div>
			) : null}
			<div>
				<CopyButton copiedLabel={t("copied")} value={textOf(runs, known)}>
					{t("copy")}
				</CopyButton>
			</div>
		</div>
	);
}

function UltimateSection(props: {
	readonly ours: PluginSource;
	readonly news: News;
	readonly ticks: { readonly roam: boolean; readonly ultimate: boolean };
	readonly setTicks: (
		change: (was: { roam: boolean; ultimate: boolean }) => { roam: boolean; ultimate: boolean },
	) => void;
}) {
	const { t } = useMessages(messages);
	const { ours, news } = props;
	const { ultimate, running } = news;
	const offered = news.ultimateOffered;
	const releases = offered ? (ultimate?.releases ?? []) : [];
	const titles = releases.flatMap(({ titles }) => titles);
	const shown = titles.slice(0, TITLES);
	const all = releases.reduce((sum, { landings, titles }) => sum + Math.max(landings, titles.length), 0);
	const [latest] = releases;
	const runs = !ours.git
		? [t("noGit")]
		: ours.commit === null
			? [t("unknown")]
			: ours.madeOf !== ""
				? [t("date", ours.commit.at), t("asOf", short(ours.madeOf))]
				: [t("date", ours.commit.at), ours.version === "" ? "" : short(ours.commit.id)];
	return (
		<Section
			head={`${versionOf(ours) || t("unknown")}${offered && ultimate !== null ? ` → ${ultimate.newest}` : ""}`}
			more={Math.max(0, all - shown.length)}
			name="Ultimate"
			newest={
				!offered || ultimate === null
					? null
					: latest === undefined
						? [ultimate.newest]
						: [t("date", latest.at), latest.asOf === "" ? "" : t("asOf", short(latest.asOf))]
			}
			on={offered}
			runs={runs}
			sign={<USign on={offered} />}
			tick={
				offered && running === null ? (
					<Tick
						checked={props.ticks.ultimate}
						label={t("tickUltimate")}
						onChange={(on) => props.setTicks((was) => ({ ...was, ultimate: on }))}
					/>
				) : null
			}
			titles={shown}
		>
			{ultimate?.kind === "checkout" ? <div className={styles.wrote}>{t("nothingHere")}</div> : null}
			<Notes source={ours} />
		</Section>
	);
}

/** What only shows when it is so. */
function Notes({ source }: { readonly source: PluginSource }) {
	const { t } = useMessages(messages);
	return (
		<>
			{source.edited ? <div>{t("ranEdited")}</div> : null}
			{source.newerCount === 0 ? null : <div>{t("waits", source.newerCount).replace(/:$/, "")}</div>}
			{source.next !== null && source.newerCount === 0 ? <div>{t("waitsOther", short(source.next.id))}</div> : null}
			{source.waits && source.next === null ? <div>{t("waitsFiles")}</div> : null}
			{source.uncommitted === 0 ? null : <div>{t("uncommitted", source.uncommitted)}</div>}
			{source.failed.length === 0 ? null : <div>{t("fails", source.failed.join(", "))}</div>}
		</>
	);
}

function Section(props: {
	readonly name: string;
	readonly sign?: ReactNode;
	readonly head: string;
	readonly on?: boolean;
	readonly runs: readonly string[];
	readonly newest?: readonly string[] | null;
	readonly titles?: readonly string[];
	readonly more?: number;
	readonly tick?: ReactNode;
	readonly children?: ReactNode;
}) {
	const { t } = useMessages(messages);
	const line = (parts: readonly string[]) => parts.filter((each) => each !== "").join(" · ");
	const { titles = [], more = 0 } = props;
	return (
		<div className={styles.section} data-bar-run={props.name}>
			<div className={styles.head}>
				{props.sign}
				<span className={styles.bright}>{props.name}</span>
				<span className={styles.version} data-on={props.on || undefined}>
					{props.head}
				</span>
			</div>
			<div className={styles.rows}>
				{props.runs.length === 0 ? null : (
					<>
						<span>{t("runsRow")}</span>
						<span>{line(props.runs)}</span>
					</>
				)}
				{props.newest == null ? null : (
					<>
						<span>{t("newestRow")}</span>
						<span>{line(props.newest)}</span>
					</>
				)}
			</div>
			{titles.length === 0 ? null : (
				<ul className={styles.titles}>
					{titles.map((each, at) => (
						// Two releases may share a title.
						// biome-ignore lint/suspicious/noArrayIndexKey: the list is drawn anew as a whole
						<li key={at}>{each}</li>
					))}
					{more === 0 ? null : <li className={styles.more}>{t("andMore", more)}</li>}
				</ul>
			)}
			{props.children}
			{props.tick}
		</div>
	);
}

function Tick(props: { readonly checked: boolean; readonly label: string; readonly onChange: (on: boolean) => void }) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: Elanor's checkbox is the control
		<label className={styles.tick}>
			<Checkbox.Root checked={props.checked} onCheckedChange={(on: boolean) => props.onChange(on)}>
				<Checkbox.Indicator />
			</Checkbox.Root>
			<span>{props.label}</span>
		</label>
	);
}

/** All of it for a bug report: in English, whose readers may be anywhere, with whole ids and times in UTC. */
function textOf({ roam, sources }: Told, known: Known | undefined): string {
	const line = ({ id, title, at }: Commit) => (title === "" ? id : `${id} ${new Date(at).toISOString()} ${title}`);
	const some = (what: string, all: readonly Commit[], count: number) =>
		count === 0 ? [] : [`${what}: ${count}`, ...all.map((each) => `  ${line(each)}`)];
	const code = (now: Code) => [
		`version: ${now.version || "unknown"}`,
		...(now.build === "" ? [] : [`build: ${now.build}`]),
		...(now.commit === null ? [] : [`${now.main ? "main" : "commit"}: ${line(now.commit)}`]),
		...(now.tag === "" ? [] : [`commits after ${now.tag}: ${now.after}`]),
		...(now.patched && now.patchCount === 0 ? ["patches: Ultimate's"] : some("patches", now.patches, now.patchCount)),
	];
	const { git, now, next, uncommitted, folder } = roam;
	const news = known?.roam;
	const ultimate = known?.ultimate;
	const update = known?.update;
	const sorted = sources.toSorted((a, b) => Number(b.ultimate) - Number(a.ultimate) || (a.name < b.name ? -1 : 1));
	const parts = [
		[
			"Pi Roam",
			...code(now),
			...(git && now.commit === null ? ["commit: unknown"] : []),
			...(next === null ? [] : ["waits for a restart:", ...code(next).map((each) => `  ${each}`)]),
			...(uncommitted === 0 ? [] : [`uncommitted files: ${uncommitted}`]),
			`folder: ${folder}`,
			...(news == null || news.newest === null
				? []
				: [
						`newest: ${news.kind === "build" ? `build ${news.newestBuild} ` : ""}${line(news.newest)}`,
						`commits newer: ${news.count < 0 ? "unknown" : news.count}`,
					]),
		],
		...sorted.map((each) => [
			each.ultimate ? "Ultimate" : "Plugins",
			`source: ${each.name}`,
			...(each.version === "" ? [] : [`version: ${each.version}`]),
			...(each.git
				? [`commit: ${each.commit === null ? "unknown" : line(each.commit)}`]
				: ["commit: none, no git repository"]),
			...(each.madeOf === "" ? [] : [`release of: ${each.madeOf}`]),
			...(each.ultimate && ultimate != null && ultimate.kind === "release"
				? [`newest release: ${ultimate.newest}`, `builds it fits: ${ultimate.builds.join(", ") || "none"}`]
				: []),
			...(each.edited ? ["loaded with uncommitted changes"] : []),
			...some("commits not loaded", each.newer, each.newerCount),
			...(each.next === null ? [] : [`folder is at: ${line(each.next)}`]),
			...(each.waits && each.next === null ? ["changed files not loaded"] : []),
			...(each.uncommitted === 0 ? [] : [`uncommitted files: ${each.uncommitted}`]),
			...(each.failed.length === 0 ? [] : [`fails to load: ${each.failed.join(", ")}`]),
		]),
		...(known === undefined || known.checkedAt === NO_TIME
			? []
			: [
					[
						`checked: ${new Date(known.checkedAt).toISOString()}`,
						...(known.failed === "" ? [] : [`failed: ${known.failed}`]),
					],
				]),
		...(update == null
			? []
			: [
					[
						`last update: ${update.outcome || "runs"} at "${update.step}", ${new Date(update.at).toISOString()}`,
						...(update.summary === "" ? [] : [`  ${update.summary}`]),
					],
				]),
	];
	return parts.map((lines) => lines.join("\n")).join("\n\n");
}
