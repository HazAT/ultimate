// The project's own apps: things of plugins that are neither Pi Roam's nor Ultimate's. Each a row as the lander's: its
// sign on a tile tinted in the sign's own colour, its name, and below it the app's own line where it gives one.
import { type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { type ComponentType, type ReactNode, useLayoutEffect, useMemo, useRef } from "react";
import { even } from "./even.tsx";
import type { ThingRow } from "./projects.ts";
import styles from "./rail.module.css";
import tree from "./tree.module.css";

/** The colour a sign is drawn in, for its tile; none where it takes the text's. */
function useTint() {
	const box = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		const tile = box.current;
		const drawn = tile?.querySelector(
			"svg path, svg circle, svg rect, svg ellipse, svg polygon, svg line, svg polyline",
		);
		if (!tile || !drawn) return;
		const own = getComputedStyle(drawn);
		const text = getComputedStyle(tile).color;
		const colour = [own.stroke, own.fill].find((each) => each !== "none" && !each.startsWith("url") && each !== text);
		if (colour !== undefined) tile.style.setProperty("--tile", colour);
	}, []);
	return box;
}

/** The app's sign on its tile. */
function AppTile({ children }: { readonly children: ReactNode }) {
	const box = useTint();
	return (
		<span className={`${styles.tile} ${tree.appTile}`} ref={box}>
			{children}
		</span>
	);
}

/** What stands below its name: its own line or mark, else its kind where the name doesn't say it; none: nothing. */
function belowOf(model: RailModel, row: ThingRow) {
	const { line: Line, mark: Mark } = model.look(row);
	if (Line !== undefined) return <Line row={row} />;
	if (Mark !== undefined) return <Mark row={row} />;
	return row.kindTitle !== undefined && row.kindTitle !== row.name ? <span>{row.kindTitle}</span> : undefined;
}

/** Each app a row of its own: Pi Roam's row with its menu, the tile in the column of the tiles above. */
export function Apps({ model, rows }: { readonly model: RailModel; readonly rows: readonly ThingRow[] }) {
	const shown = useMemo<RailModel>(() => {
		// One component for each sign, as a new one would be drawn anew.
		const tiles = new Map<unknown, ComponentType<{ readonly row: RailRow }>>();
		const tileOf = (row: RailRow) => {
			const icon = model.look(row).icon;
			let made = tiles.get(icon.component);
			if (made === undefined) {
				if (icon.kind === "row") {
					const Drawn = icon.component;
					made = ({ row: each }) => (
						<AppTile>
							<Drawn row={each} />
						</AppTile>
					);
				} else {
					const Icon = even(icon.component);
					made = () => (
						<AppTile>
							<Icon />
						</AppTile>
					);
				}
				tiles.set(icon.component, made);
			}
			return { kind: "row", component: made } as const;
		};
		return {
			...model,
			look: (each) => ({ ...model.look(each), lead: "icon", icon: tileOf(each), mark: undefined, line: undefined }),
		};
	}, [model]);
	return (
		<div className={tree.apps} data-ultimate-apps="">
			{rows.map((row) => {
				const below = belowOf(model, row);
				return (
					<div
						className={`${styles.entry} ${tree.app} ${below === undefined ? styles.oneLine : ""}`}
						data-one={below === undefined ? "" : undefined}
						data-ultimate-row="app"
						key={row.thing}
					>
						<RailRowView model={shown} row={row} />
						{below === undefined ? null : <p className={styles.below}>{below}</p>}
					</div>
				);
			})}
		</div>
	);
}
