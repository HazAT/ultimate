// A branch's label in its own colour, the same wherever the branch shows: its row, its tab, the cards that name it.

import type { ReactNode } from "react";
import { Branch as BranchSign } from "../shared/icons.tsx";
import type { Branch } from "./contract.ts";
import styles from "./label.module.css";

/** Gives what stands in it the branch's colour, as `--hue-text`; with `data-hue`, the branch's `hue`. */
export const hueClass = styles.hue!;

type Named = Pick<Branch, "topic" | "hue">;

/** An experiment: every coordinator in Ultimate's purple instead of its branch's own colour; `false` brings those back. */
const ONE_COLOUR = true;

/** The `data-hue` a coordinator's tile and label take. */
export const shownHue = (hue: Branch["hue"]) => (ONE_COLOUR ? "ultimate" : (hue ?? undefined));

/** Nothing for a branch that has no label: one finished before there were any. */
export function Label({ topic, hue }: Named) {
	return topic === "" ? null : (
		<span className={`${styles.label} ${hueClass}`} data-hue={shownHue(hue)} data-ultimate-label="">
			{topic}
		</span>
	);
}

/** A tile as high as a line of text, in the colour of `hue`; grey without one. */
export const Sign = ({ hue, children }: { readonly hue?: Branch["hue"]; readonly children: ReactNode }) => (
	<span aria-hidden className={`${styles.tile} ${hueClass}`} data-hue={hue ?? undefined}>
		{children}
	</span>
);

/** The sign of a branch, whose coordinator speaks or is named. */
export const CoordinatorSign = ({ hue }: Pick<Named, "hue">) => (
	<span aria-hidden className={`${styles.tile} ${hueClass}`} data-hue={shownHue(hue)}>
		<BranchSign />
	</span>
);

/** A branch's tile and its label, where text names it. */
export function TiledLabel(branch: Named) {
	return branch.topic === "" ? null : (
		<span className={styles.tiled}>
			<CoordinatorSign hue={branch.hue} />
			<Label {...branch} />
		</span>
	);
}
