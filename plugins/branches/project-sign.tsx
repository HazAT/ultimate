// A project's sign, the same wherever the project is named: two letters on its colour, or the icon its repository has in their place.
import { idOf, ThingsList, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useHeldEach } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, useMemo, useState } from "react";
import { StandingKind } from "../agent/contract.ts";
import { RepositoryKind } from "./contract.ts";
import { huesOf } from "./hues.ts";
import styles from "./project-sign.module.css";

/** What tells a project from the others beside its name. */
export type ProjectLook = { readonly hue: number; readonly icon: string | null };

const LIST = ["list"] as const;
const ICON = ["icon"] as const;

/** How each of `projects` with an @ultimate looks. Its colour depends on the others', so give all this reader sees. */
export function useProjectLooks(projects: readonly WorkspaceId[]): ReadonlyMap<WorkspaceId, ProjectLook> {
	const standings = useThingOfEach(projects, StandingKind);
	const repositories = useThingOfEach(projects, RepositoryKind);
	const icons = useHeldEach(RepositoryKind.contract, repositories, ICON);
	return useMemo(() => {
		const iconOf = (project: WorkspaceId) => {
			const hold = icons[repositories.findIndex(({ workspace }) => workspace === project)];
			return hold?.kind === "ready" ? (hold.held.data.icon ?? null) : null;
		};
		return new Map([...huesOf(standings)].map(([project, hue]) => [project, { hue, icon: iconOf(project) }]));
	}, [standings, repositories, icons]);
}

function useThingOfEach<K extends typeof StandingKind | typeof RepositoryKind>(
	projects: readonly WorkspaceId[],
	Kind: K,
) {
	const lists = useHeldEach(
		ThingsList,
		projects.map((workspace) => ({ workspace, kind: Kind.name, from: "here" as const })),
		LIST,
	);
	return useMemo(
		() =>
			lists.flatMap((list, at) => {
				const row = list.kind === "ready" ? list.held.data.list.rows[0] : undefined;
				const thing = row && idOf(Kind, row);
				return thing === undefined ? [] : [{ workspace: projects[at]!, thing }];
			}),
		[lists, projects, Kind],
	);
}

type SignProps = {
	readonly name: string;
	readonly look: ProjectLook;
	/** Of one that isn't open, beside one that is. */
	readonly quiet?: boolean;
};

export function ProjectSign({ name, look: { hue, icon }, quiet = false }: SignProps) {
	const [broken, setBroken] = useState<string>();
	const address = icon === null || icon === broken ? undefined : `data:image/svg+xml,${encodeURIComponent(icon)}`;
	return (
		<span
			aria-hidden
			className={styles.sign}
			data-quiet={quiet ? "" : undefined}
			data-ultimate-project-sign={address === undefined ? "letters" : "icon"}
			style={{ "--hue": hue } as CSSProperties}
		>
			{address === undefined ? (
				lettersOf(name)
			) : (
				<>
					<span className={styles.icon} style={{ maskImage: `url("${address}")` }} />
					{/* A mask doesn't tell that it can't be drawn. */}
					<img alt="" hidden onError={() => setBroken(icon ?? undefined)} src={address} />
				</>
			)}
		</span>
	);
}

/** Two letters that stand for `name`: those its first two words begin with, "and" and the like aside, else its first two. */
function lettersOf(name: string): string {
	const [first = "", ...others] = name.match(/[\p{L}\p{N}]+/gu) ?? [];
	const second = others.find((word) => word.length > 3) ?? others[0];
	const letters = second === undefined ? [...first].slice(0, 2) : [[...first][0], [...second][0]];
	return letters.join("").toUpperCase();
}
