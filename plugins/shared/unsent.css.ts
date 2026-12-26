import { css, sheet } from "./sheet.ts";

export default sheet(
	"unsent",
	css`
.unsent {
	min-inline-size: 0;
	margin-block-start: 0.375rem;
	border: 1px solid var(--semantic-color-border-secondary);
	border-radius: var(--semantic-dimension-radius-small);
	color: var(--semantic-color-text-primary);
	font: var(--semantic-typography-ui-secondary-font-size) / 1.625 var(--semantic-font-family-ui);
}

.head {
	display: flex;
	align-items: center;
	gap: 0.25rem;
	padding: 0.25rem 0.375rem 0 0.75rem;
	color: var(--semantic-color-text-secondary);
	font: var(--semantic-typography-ui-tertiary-font-size) / 1.5 var(--semantic-font-family-code);
}

.title {
	flex: 1;
	min-inline-size: 0;
	color: var(--semantic-color-text-warning);
}

.words {
	max-block-size: 12lh;
	margin: 0;
	overflow-y: auto;
	padding: 0 0.75rem 0.5rem;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}

@media (width < 48rem) {
	.head {
		font-size: var(--semantic-typography-ui-tertiary-font-size);
	}
}
`,
);
