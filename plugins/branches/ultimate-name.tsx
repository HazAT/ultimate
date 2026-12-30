// Ultimate wherever it is named: a project's @ultimate by its project's sign, name and the wordmark; the one above all
// projects by its U and the wordmark.
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, type CSSProperties, useMemo } from "react";
import { unmarked } from "../shared/first-words.ts";
import { UltimateMark } from "../shared/mark.tsx";
import { type ProjectLook, ProjectSign, useProjectLooks } from "./project-sign.tsx";
import styles from "./ultimate-name.module.css";

/** Whose Ultimate: a project's, or with none the one above all projects. */
type Whose = { readonly project?: WorkspaceId | null | undefined };

const CHILDREN = ["children"] as const;
const INFO = ["info"] as const;

/** A project's name and look; `undefined` while it loads, or where this reader can't see it. */
export function useProject(
	project: WorkspaceId | null | undefined,
): { readonly name: string; readonly look: ProjectLook } | undefined {
	const pi = useWorkspace(project ? PI_WORKSPACE : undefined, CHILDREN);
	const rows = pi.kind === "ready" ? pi.held.data.children.rows : undefined;
	// Its colour depends on the others'.
	const projects = useMemo(
		() => (rows ?? []).flatMap(({ kind, workspace }) => (kind === Project.name ? [workspace] : [])),
		[rows],
	);
	const looks = useProjectLooks(projects);
	const look = project ? looks.get(project) : undefined;
	const info = useWorkspace(project || undefined, INFO);
	const name = info.kind === "ready" ? unmarked(info.held.data.info.name) : undefined;
	return look === undefined || name === undefined ? undefined : { name, look };
}

/** Its sign, as high as a line of text. A project's keeps its room empty while it loads: a U first would flash. */
export function UltimateSign({ project }: Whose) {
	const known = useProject(project);
	return (
		<span aria-hidden className={styles.tile} data-ultimate-sign="">
			{!project ? <UltimateMark /> : known && <ProjectSign look={known.look} name={known.name} />}
		</span>
	);
}

/**
 * One component for each project, for the places that take a sign as a component; `"loading"` while it isn't known whose
 * it is, an empty room.
 */
const signs = new Map<WorkspaceId | null | "loading", ComponentType>();
export function ultimateSignOf(project: WorkspaceId | null | "loading"): ComponentType {
	const made =
		signs.get(project) ??
		(project === "loading"
			? () => <span aria-hidden className={styles.tile} />
			: () => <UltimateSign project={project} />);
	signs.set(project, made);
	return made;
}

/** The same in grey: Ultimate in a chat beside @ultimate's own, a side chat. */
export const SideSign = () => (
	<span aria-hidden className={`${styles.tile} ${styles.side}`}>
		<UltimateMark quiet />
	</span>
);

/** Ultimate's name in wide capitals, as in the sidebar, in the size of its place. A screen reader says the word. */
export const Wordmark = () => (
	<span aria-label="Ultimate" className={styles.wordmark} role="img">
		ULTIMATE
	</span>
);

/**
 * Its sign and name. A project's: the project's name in its colour, then the wordmark; `stacked`, the name above the wordmark
 * beside a sign as high as both; `inline`, in a line of words, without the wordmark, so that the name has its room. The one
 * above all: the U and the wordmark, its name.
 */
export function UltimateName({
	project,
	stacked = false,
	inline = false,
}: Whose & { readonly stacked?: boolean; readonly inline?: boolean }) {
	const known = useProject(project);
	if (!project)
		return (
			<span className={styles.name}>
				<UltimateSign />
				<Wordmark />
			</span>
		);
	if (known === undefined) return <span className={styles.name} data-stacked={stacked || undefined} />;
	const { name, look } = known;
	return (
		<span
			className={styles.name}
			data-stacked={stacked || undefined}
			style={{ "--hue": look.hue } as CSSProperties}
			title={name}
		>
			{stacked ? (
				<ProjectSign look={look} name={name} />
			) : (
				<span aria-hidden className={styles.tile} data-ultimate-sign="">
					<ProjectSign look={look} name={name} />
				</span>
			)}
			<span className={styles.lines}>
				<span className={styles.project}>{name}</span>
				{inline ? null : <Wordmark />}
			</span>
		</span>
	);
}
