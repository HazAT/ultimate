import { css, sheet } from "./sheet.ts";

export default sheet(
	"failure",
	css`
.line {
	display: flex;
	align-items: start;
	gap: 0.5rem;
	inline-size: 100%;
	min-inline-size: 0;
	color: var(--semantic-color-text-secondary);
	overflow-wrap: anywhere;
}

.words {
	flex: 0 1 auto;
	min-inline-size: 0;
}

.fold {
	margin: 0;
	padding: 0;
	border: 0;
	background: none;
	font: inherit;
	text-align: start;
	cursor: pointer;
}

.fold:hover {
	color: var(--semantic-color-text-primary);
}

.fold:focus-visible {
	border-radius: 0.125rem;
	outline: 2px solid var(--semantic-color-focus-ring);
	outline-offset: 2px;
}

/* A finger's size: it reaches over the line above it. */
@media (pointer: coarse) {
	.fold {
		position: relative;
	}

	.fold::after {
		position: absolute;
		inset: -1rem 0 -0.75rem;
		content: "";
	}
}

.fold > svg {
	flex: none;
	inline-size: 0.875rem;
	block-size: 0.875rem;
	margin-block-start: 0.125em;
	transition: rotate var(--semantic-transition-feedback);
}

.fold[aria-expanded="true"] > svg {
	rotate: 90deg;
}

.all {
	--semantic-typography-code-primary: var(--semantic-typography-code-secondary);
	margin-block-start: 0.375rem;
}
`,
);
