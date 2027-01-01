// The line above the handoff card, and the card in the purple of @ultimate's messages.
import { css, sheet } from "../shared/sheet.ts";

export default sheet(
	"handoff-card",
	css`
.handoff {
	display: flex;
	flex-direction: column;
	gap: 0.75rem;
	min-inline-size: 0;
}

/* As a card of "news-card.module.css": the bubble gives way, as do the sender's line and the time, which the card says
 * itself. On attributes of Pi Roam's own tests: without them, the card only stands in a bubble again. */
:has(> * > [data-transcript-drawn] > .handoff) {
	grid-template-columns: minmax(0, 1fr);
}

:has(> [data-transcript-drawn] > .handoff) {
	inline-size: 100%;
	max-inline-size: none;
	padding: 0;
	background: none;
}

/* What stands beside the card takes that it is there as a value: a rule that ended below the \`:has()\` would have the page
 * styled anew with each element that comes in. The attribute twice below: as specific as with the \`:has()\`. */
:where([data-transcript-user] > *):has(> [data-transcript-drawn] > .handoff) {
	--ultimate-handoff: 1;
}

@container style(--ultimate-handoff: 1) {
	:is([data-transcript-user][data-transcript-user] > *) > :not([data-transcript-drawn]) {
		display: none;
	}
}

.card {
	--accent: oklch(0.627 0.265 303.9);
}

/* A specialist's start, in its colour; a side chat's keeps the card's quiet grey. */
.hued {
	--accent: var(--hue-text);
}

/* Who it is and where work goes, in words: what one reads, not a fact of the system. */
.about {
	padding: 0.25rem 0.75rem 0.375rem;
	border-block-start: 1px solid color-mix(in oklab, var(--semantic-color-border-secondary) 60%, transparent);
	color: var(--semantic-color-text-primary);
	font: var(--semantic-typography-ui-secondary);
	overflow-wrap: anywhere;
}

.about > p {
	margin: 0;
}

.about > p + p {
	margin-block-start: 0.25rem;
	color: var(--semantic-color-text-secondary);
}

.sign {
	display: inline-flex;
	flex: none;
	color: var(--semantic-color-text-link);
}

.fork {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 0.375rem;
	min-inline-size: 0;
	margin: 0;
	color: var(--semantic-color-text-secondary);
	font-family: var(--semantic-font-family-code);
	font-size: var(--semantic-typography-ui-tertiary-font-size);
	line-height: 1.25rem;
	white-space: nowrap;
}

.fork::before,
.fork::after {
	flex: 1;
	min-inline-size: 1rem;
	border-block-start: 1px dashed var(--semantic-color-border-secondary);
	content: "";
}

.fork::before {
	margin-inline-end: 0.375rem;
}

.fork::after {
	margin-inline-start: 0.375rem;
}

.fork svg {
	inline-size: 0.875rem;
	block-size: 0.875rem;
}

.from,
.by {
	display: flex;
	gap: 0.375rem;
	align-items: center;
	min-inline-size: 0;
}

/* One line at any width: a long name is cut, never put on a line of its own. */
.card > header {
	flex-wrap: nowrap;
	white-space: nowrap;
}

.title {
	flex: none;
	color: var(--semantic-color-text-primary);
	font-weight: 500;
}

.way {
	display: inline-flex;
	flex: none;
	align-items: center;
	gap: 0.25rem;
	margin-inline-start: auto;
	color: inherit;
	text-decoration: none;
}

.way:hover {
	color: var(--semantic-color-text-primary);
}

.brief {
	--semantic-typography-prose-primary-font-family: var(--semantic-font-family-ui);
	--semantic-typography-prose-primary-font-size: var(--semantic-typography-ui-secondary-font-size);
	padding: 0.5rem 0.75rem;
	color: var(--semantic-color-text-primary);
	font: var(--semantic-typography-ui-secondary);
	overflow-wrap: anywhere;
}

.handoff .brief :is(p, ul, ol, blockquote) {
	max-inline-size: none;
	font-size: inherit;
	line-height: 1.6;
}

/* As headings of an answer, smaller: the card is a part of the page, not a page. */
.handoff .brief :is(h1, h2, h3, h4, h5, h6) {
	margin-block: 1.4em 0.5em;
	font-size: var(--semantic-typography-ui-secondary-font-size);
	font-weight: 600;
	line-height: 1.35;
	letter-spacing: -0.012em;
}

.handoff .brief :is(h1, h2) {
	font-size: var(--semantic-typography-prose-primary-font-size);
}

.handoff .brief > * > :first-child {
	margin-block-start: 0;
}

.group {
	min-block-size: 1.5rem;
	padding-inline: 0.75rem;
	border-block-start: 1px solid color-mix(in oklab, var(--semantic-color-border-secondary) 60%, transparent);
	box-sizing: border-box;
}

/* The line above them is there already. */
.group:first-child,
.nested > :first-child > button {
	border-block-start: 0;
}

/* One step in: its rows' arrows stand below the words of the row that has them. */
.nested {
	padding-inline-start: 1.375rem;
}

/* The list is as long as it is; only a text scrolls, in a box of its own. */
.text {
	max-block-size: 60vh;
	margin: 0;
	padding: 0.25rem 0.75rem 0.5rem 2.125rem;
	overflow-y: auto;
	font: inherit;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}

/* Who and why, unfolded: lines in the words' place below the label, the server's or the starter's word in the quiet colour. */
.lines {
	display: flex;
	flex-direction: column;
	padding: 0.25rem 0.75rem 0.5rem 2.125rem;
	color: var(--semantic-color-text-primary);
	overflow-wrap: anywhere;
}

.lines > .quiet {
	color: var(--semantic-color-text-secondary);
}

.lines > * + .quiet {
	margin-block-start: 0.25rem;
}

.lines > .brief {
	padding: 0 0 0.25rem;
}

.said {
	min-inline-size: 0;
}

@media (pointer: coarse) {
	/* As large as a finger, over the row beside it, without taking room. */
	.way {
		position: relative;
		z-index: 1;
	}

	.way::after {
		position: absolute;
		inset-block: calc((2.75rem - 100%) / -2);
		inset-inline: -0.75rem;
		content: "";
	}

	/* Nothing to press. */
	.card .foot > * {
		min-block-size: 1.5rem;
	}
}

@media (width < 48rem) {
	.text,
	.lines {
		padding-inline-start: 0.75rem;
	}

	.wide,
	header > .way > span {
		display: none;
	}
}
`,
);
