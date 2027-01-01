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
		return new Map(
			[...huesOf(standings)].map(([project, hue]) => {
				const icon = iconOf(project);
				return [project, { hue: (icon === null ? null : hueOf(icon)) ?? hue, icon }];
			}),
		);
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
	/** A tile of a group's sign: as large as its place there, its colour alone where it has no icon. */
	readonly small?: boolean;
};

export function ProjectSign({ name, look: { hue, icon }, quiet = false, small = false }: SignProps) {
	const [broken, setBroken] = useState<string>();
	const address = icon === null || icon === broken ? undefined : `data:image/svg+xml,${encodeURIComponent(icon)}`;
	const letters = small ? null : lettersOf(name);
	return (
		<span
			aria-hidden
			className={styles.sign}
			data-quiet={quiet ? "" : undefined}
			data-small={small ? "" : undefined}
			data-ultimate-project-sign={address === undefined ? "letters" : "icon"}
			style={{ "--hue": hue } as CSSProperties}
		>
			{address === undefined ? (
				letters
			) : (
				<>
					{icon !== null && isDrawn(icon) ? null : (
						<span className={styles.icon} style={{ maskImage: `url("${address}")` }} />
					)}
					{/* A mask doesn't tell that it can't be drawn. */}
					<img
						alt=""
						className={styles.drawn}
						hidden={icon === null || !isDrawn(icon)}
						onError={() => setBroken(icon ?? undefined)}
						src={address}
					/>
				</>
			)}
		</span>
	);
}

const COLOUR = /\s(?:fill|stroke|color)\s*=\s*["']#([\da-f]{6}|[\da-f]{3})["']/gi;

/** The colours an icon is drawn in, as hex digits, in their order. */
const coloursOf = (icon: string) => [...icon.matchAll(COLOUR)].map(([, hex]) => hex!.toLowerCase());

/** Whether an icon is drawn in colours of its own, a ground included: then it shows as drawn, filling the tile. */
const isDrawn = (icon: string) => new Set(coloursOf(icon)).size > 1;

/**
 * The hue of the first colour an icon is drawn in, which the project chose for itself; `null` for none, or one as grey
 * as black or white. Only its hue counts: how light and strong it is stays the page's.
 */
function hueOf(icon: string): number | null {
	const hex = coloursOf(icon)[0];
	if (hex === undefined) return null;
	const [red, green, blue] = (hex.length === 3 ? [...hex].map((digit) => digit + digit) : hex.match(/../g)!).map(
		(pair) => {
			const c = Number.parseInt(pair, 16) / 255;
			return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		},
	) as [number, number, number];
	// sRGB to OKLab, as `oklch()` takes it.
	const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
	const m = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
	const s = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
	const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	const b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
	if (Math.hypot(a, b) < 0.04) return null;
	return Math.round((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
}

/** Two letters that stand for `name`: those its first two words begin with, "and" and the like aside, else its first two. */
function lettersOf(name: string): string {
	const [first = "", ...others] = name.match(/[\p{L}\p{N}]+/gu) ?? [];
	const second = others.find((word) => word.length > 3) ?? others[0];
	const letters = second === undefined ? [...first].slice(0, 2) : [[...first][0], [...second][0]];
	return letters.join("").toUpperCase();
}
