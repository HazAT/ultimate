// Twice, to win over the panel's own width whatever the order of the style sheets.
import { css, sheet } from "./sheet.ts";

export default sheet(
	"phone-panel",
	css`
@media (width < 48rem) {
	.panel.panel {
		box-sizing: border-box;
		inline-size: calc(100vw - 1.5rem);
		max-inline-size: none;
	}
}
`,
);
