import { css, sheet } from "./sheet.ts";

export default sheet(
	"place-note",
	css`
.note {
	box-sizing: border-box;
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: var(--semantic-dimension-space-gap-small) var(--semantic-dimension-space-gap-medium);
	inline-size: var(--ultimate-note-width, min(48rem, 100cqi, 100%));
	padding: 0.625rem 0.75rem;
	border: 1px solid var(--semantic-color-border-secondary);
	border-radius: var(--semantic-dimension-radius-small);
	text-align: start;
}

.icon {
	display: flex;
	flex: none;
	color: var(--semantic-color-text-link);
}

.words {
	display: flex;
	flex: 1 1 9rem;
	flex-direction: column;
	min-inline-size: 0;
}

.title {
	color: var(--semantic-color-text-primary);
	font: var(--semantic-typography-ui-secondary);
	font-weight: 500;
}

.line {
	color: var(--semantic-color-text-secondary);
	font: var(--semantic-typography-ui-tertiary);
}
`,
);
