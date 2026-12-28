// Ultimate's mark, as ultimate.engineer draws it (`site/favicon.svg`): a U with round ends over a darker copy of itself,
// on a purple tile. It fills the box it stands in and takes that box's corner. Quiet, it is the same drawing in the grey
// of the text around it: a side chat, or a sign that has nothing to say yet. The files of it are `shell/mark.svg` and
// `setup/mark.svg` (the browser's tab, the foot's key, setup) and `shell/letter.svg` (one colour, on the Plugins page).
import { css, sheet } from "./sheet.ts";

/** The U, in the 32 units of the tile. */
const U = "M10 8v9a6 6 0 0 0 12 0V8";

const styles = sheet(
	"mark",
	css`
.mark {
	--letter: #c8aeff;
	--shade: #6848ba;

	display: block;
	flex: none;
	inline-size: 100%;
	block-size: 100%;
	border-radius: inherit;
	background: #422a86;
	fill: none;
	stroke-linecap: round;
	stroke-width: 5;
}

.mark > :first-child {
	stroke: var(--shade);
}

.mark > :last-child {
	stroke: var(--letter);
}

.quiet {
	--letter: currentColor;
	--shade: color-mix(in oklab, currentColor 40%, transparent);

	background: color-mix(in oklab, currentColor 14%, transparent);
}
`,
);

export function UltimateMark({ quiet = false }: { readonly quiet?: boolean }) {
	return (
		<svg
			aria-hidden="true"
			className={quiet ? `${styles.mark} ${styles.quiet}` : styles.mark}
			data-ultimate-mark={quiet ? "quiet" : ""}
			focusable="false"
			viewBox="0 0 32 32"
		>
			<path d={U} transform="translate(1.4 1.4)" />
			<path d={U} />
		</svg>
	);
}
