// A card of sections: a thin frame with a breath of its accent, every line in the code face and one height.
import { css, sheet } from "./sheet.ts";

export default sheet(
	"section-card",
	css`
.card {
	--accent: var(--semantic-color-text-secondary);
	min-inline-size: 0;
	overflow: hidden;
	border: 1px solid color-mix(in oklab, var(--accent) 25%, transparent);
	border-radius: var(--semantic-dimension-radius-small);
	background: color-mix(in oklab, var(--accent) 7%, transparent);
	color: var(--semantic-color-text-secondary);
	font-family: var(--semantic-font-family-code);
	font-size: var(--semantic-typography-ui-tertiary-font-size);
	line-height: 1.25rem;
}

.head {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0 0.5rem;
	min-block-size: 1.5rem;
	padding: 0.125rem 0.75rem;
}

.row {
	display: flex;
	box-sizing: border-box;
	align-items: center;
	gap: 0.5rem;
	inline-size: 100%;
	min-inline-size: 0;
	/* One cell high. */
	min-block-size: 1.5rem;
	padding: 0 0.75rem;
	border: 0;
	border-block-start: 1px solid color-mix(in oklab, var(--semantic-color-border-secondary) 60%, transparent);
	background: none;
	color: inherit;
	font: inherit;
	text-align: start;
}

button.row {
	cursor: pointer;
}

button.row:hover {
	color: var(--semantic-color-text-primary);
}

button.row:focus-visible {
	outline: 2px solid var(--semantic-color-focus-ring);
	outline-offset: -2px;
}

:is(.head, .row) svg {
	flex: none;
	inline-size: 0.875rem;
	block-size: 0.875rem;
}

.row > svg {
	color: var(--semantic-color-text-link);
}

.chevron {
	display: inline-flex;
	flex: none;
	inline-size: 0.875rem;
}

.chevron svg {
	transition: rotate var(--semantic-transition-feedback);
}

[data-panel-open] > .chevron svg {
	rotate: 90deg;
}

.label {
	flex: 0 1 auto;
	min-inline-size: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	color: var(--semantic-color-text-primary);
}

.detail {
	flex: 1 1 0;
	min-inline-size: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.end {
	display: flex;
	flex: none;
	align-items: center;
	font-variant-numeric: tabular-nums;
}

.panel {
	border-block-start: 1px solid color-mix(in oklab, var(--semantic-color-border-secondary) 40%, transparent);
}

@media (pointer: coarse) {
	.row {
		min-block-size: 2.75rem;
	}
}
`,
);
