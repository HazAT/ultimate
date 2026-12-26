// What this Pi runs, for its owners: in the bar Pi Roam's commit and Ultimate's, told apart by colour; all else behind a press.
import { CopyButton } from "@earendil-works/elanor-react";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect } from "react";
import styles from "./bar.module.css";
import { type Code, type Commit, type PluginSource, Runs, type Told } from "./contract.ts";
import { Item } from "./item.tsx";
import { messages } from "./messages.ts";

const RUNS = ["runs"] as const;
type Held = Extract<ReturnType<typeof useHeld<typeof Runs, typeof RUNS>>, { kind: "ready" }>["held"];

const short = (id: string) => id.slice(0, 7);
/** As its makers name it: a release's number, or a commit of `main`. */
function nameOf({ version, main, commit, tag, after }: Code): string {
	if (commit === null) return version;
	if (tag !== "" && after === 0) return tag.replace(/^v/, "");
	return `${main ? "main " : ""}${short(commit.id)}`;
}
/** Empty: not known. */
const versionOf = ({ commit, madeOf, version }: PluginSource) => version || short(madeOf || (commit?.id ?? ""));

/** With a sign that patches are on top. `git`: of a checkout, whose version alone would pass for the release. */
function useName() {
	const { t } = useMessages(messages);
	return (code: Code, git = false) =>
		git && code.commit === null ? t("unknown") : `${nameOf(code)}${code.patched ? ` ${t("patched")}` : ""}`;
}

export function Running() {
	const { t } = useMessages(messages);
	const told = useName();
	const hold = useHeld(Runs, {}, RUNS);
	// Refused to whoever is no owner.
	if (hold.kind !== "ready") return null;
	const { runs } = hold.held.data;
	if (runs === null) return null;
	const { git, now, next } = runs.roam;
	const ours = runs.sources.find(({ ultimate }) => ultimate);
	const names = [`Pi Roam ${told(now, git)}`, ...(next === null ? [] : [told(next)])];
	const isUnknown = git && now.commit === null;
	return (
		<Item detail={<Details held={hold.held} runs={runs} />} name={t("runsName")}>
			<span title={names.join(" → ")}>
				{isUnknown ? "?" : nameOf(now).replace("main ", "")}
				{next === null ? "" : " →"}
			</span>
			{ours === undefined ? null : (
				<span
					className={styles.ours}
					title={`Ultimate ${versionOf(ours) || t("unknown")}${ours.edited ? ` ${t("edited")}` : ""}${ours.next === null ? "" : ` → ${short(ours.next.id)}`}`}
				>
					{versionOf(ours) || "?"}
					{ours.next === null ? "" : " →"}
				</span>
			)}
		</Item>
	);
}

function Details({ held, runs }: { readonly held: Held; readonly runs: Told }) {
	const { t } = useMessages(messages);
	const told = useName();
	const { overlap } = useAction(held);
	// The folders may have changed since the last load.
	useEffect(() => void overlap((ctx) => held.plain.look({}, ctx)), [held, overlap]);
	const { git, now, next, uncommitted, folder } = runs.roam;
	const sources = runs.sources.toSorted(
		(a, b) => Number(b.ultimate) - Number(a.ultimate) || (a.name < b.name ? -1 : 1),
	);
	return (
		<div className={styles.runs} data-bar-runs="">
			<Run name="Pi Roam" version={told(now, git)}>
				<CommitLines commit={now.commit} />
				{now.build === "" ? null : <div>{t("build", now.build)}</div>}
				{now.after === 0 ? null : <div>{t("after", now.after, now.tag)}</div>}
				{git && now.commit === null ? <div>{t("unknownRoam", now.version)}</div> : null}
				{now.patched && now.patchCount === 0 ? <div>{t("withPatches")}</div> : null}
				{now.patchCount === 0 ? null : (
					<Commits all={now.patches} count={now.patchCount} title={t("onTop", now.patchCount)} />
				)}
				{next === null ? null : (
					<>
						<div>{t("waitsRestart", told(next))}</div>
						<CommitLines commit={next.commit} />
						{next.build === "" ? null : <div>{t("build", next.build)}</div>}
					</>
				)}
				{uncommitted === 0 ? null : <div>{t("uncommitted", uncommitted)}</div>}
				<div>{folder}</div>
			</Run>
			{sources.map((source) => (
				<Run
					key={source.name}
					name={source.ultimate ? "Ultimate" : source.name}
					version={versionOf(source) || t("unknown")}
				>
					<CommitLines commit={source.commit} />
					{/* A tag stands in the head; a release's number too, and the line below names its commit. */}
					{source.version === "" || source.madeOf !== "" || source.commit === null ? null : (
						<div>{short(source.commit.id)}</div>
					)}
					{source.madeOf === "" || source.commit === null ? null : (
						<div>{t("release", short(source.commit.id))}</div>
					)}
					{source.git ? null : <div>{t("noGit")}</div>}
					{source.edited ? <div>{t("ranEdited")}</div> : null}
					{source.newerCount === 0 ? null : (
						<Commits all={source.newer} count={source.newerCount} title={t("waits", source.newerCount)} />
					)}
					{source.next !== null && source.newerCount === 0 ? (
						<div>{t("waitsOther", short(source.next.id))}</div>
					) : null}
					{source.waits && source.next === null ? <div>{t("waitsFiles")}</div> : null}
					{source.uncommitted === 0 ? null : <div>{t("uncommitted", source.uncommitted)}</div>}
					{source.failed.length === 0 ? null : <div>{t("fails", source.failed.join(", "))}</div>}
					{source.ultimate ? <div>{source.name}</div> : null}
				</Run>
			))}
			<div>
				<CopyButton copiedLabel={t("copied")} value={textOf(runs, sources)}>
					{t("copy")}
				</CopyButton>
			</div>
		</div>
	);
}

function Run(props: { readonly name: string; readonly version: string; readonly children: ReactNode }) {
	return (
		<div className={styles.run} data-bar-run={props.name}>
			<div>
				<span>{props.name}</span>
				<span className={props.name === "Ultimate" ? styles.ours : undefined}>{props.version}</span>
			</div>
			{props.children}
		</div>
	);
}

function CommitLines({ commit }: { readonly commit: Commit | null }) {
	const { t } = useMessages(messages);
	if (commit === null || commit.title === "") return null;
	return (
		<>
			<div className={styles.wrote}>{commit.title}</div>
			<div>{t("day", commit.at)}</div>
		</>
	);
}

function Commits(props: { readonly title: string; readonly all: readonly Commit[]; readonly count: number }) {
	const { t } = useMessages(messages);
	const older = props.count - props.all.length;
	return (
		<>
			<div>{props.title}</div>
			{props.all.map(({ id, title }) => (
				<div className={styles.commits} key={id}>
					<span>{short(id)}</span>
					<span className={styles.wrote}>{title}</span>
				</div>
			))}
			{older === 0 ? null : <div>{t("older", older)}</div>}
		</>
	);
}

/** All of it for a bug report: in English, whose readers may be anywhere, with whole ids and times in UTC. */
function textOf({ roam }: Told, sources: readonly PluginSource[]): string {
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
	const parts = [
		[
			"Pi Roam",
			...code(now),
			...(git && now.commit === null ? ["commit: unknown"] : []),
			...(next === null ? [] : ["waits for a restart:", ...code(next).map((each) => `  ${each}`)]),
			...(uncommitted === 0 ? [] : [`uncommitted files: ${uncommitted}`]),
			`folder: ${folder}`,
		],
		...sources.map((each) => [
			each.ultimate ? "Ultimate" : "Plugins",
			`source: ${each.name}`,
			...(each.version === "" ? [] : [`version: ${each.version}`]),
			...(each.git
				? [`commit: ${each.commit === null ? "unknown" : line(each.commit)}`]
				: ["commit: none, no git repository"]),
			...(each.madeOf === "" ? [] : [`release of: ${each.madeOf}`]),
			...(each.edited ? ["loaded with uncommitted changes"] : []),
			...some("commits not loaded", each.newer, each.newerCount),
			...(each.next === null ? [] : [`folder is at: ${line(each.next)}`]),
			...(each.waits && each.next === null ? ["changed files not loaded"] : []),
			...(each.uncommitted === 0 ? [] : [`uncommitted files: ${each.uncommitted}`]),
			...(each.failed.length === 0 ? [] : [`fails to load: ${each.failed.join(", ")}`]),
		]),
	];
	return parts.map((lines) => lines.join("\n")).join("\n\n");
}
