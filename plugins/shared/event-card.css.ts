// A line at the edge of the column, as that of a run: small, in the code face, its sign and state in the tone's colour, its
// words in the page's. What it unfolds to stands in a thin frame below, so that the line itself never moves. Elanor's tokens
// only, so that it holds without `ultimate.shell` too.
import { css, sheet } from "./sheet.ts";

export default sheet(
	"event-card",
	css`
.event,
.head {
	/* Above and below the line's words. */
	--event-room: 0.3125rem;
}

.event {
	--tone: var(--semantic-color-text-secondary);
	min-inline-size: 0;
	color: var(--semantic-color-text-primary);
	font-family: var(--semantic-font-family-ui);
	font-size: var(--semantic-typography-ui-secondary-font-size);
	line-height: 1.625;
	overflow-wrap: anywhere;
}

.rest {
	border: 1px solid var(--semantic-color-border-secondary);
	border-radius: var(--semantic-dimension-radius-small);
	background: color-mix(in oklab, var(--semantic-color-background-fill-secondary) 20%, transparent);
}

.event[data-tone="positive"] {
	--tone: var(--semantic-color-text-positive);
}

.event[data-tone="negative"] {
	--tone: var(--semantic-color-text-negative);
}

.event[data-tone="warning"] {
	--tone: var(--semantic-color-text-warning);
}

.event[data-tone="link"] {
	--tone: var(--semantic-color-text-link);
}

.head {
	/* In a chat ("../transcript/transcript.css") it counts as high as its sign: the rest lies over the room around it. */
	--over: calc((1lh + 2 * var(--event-room) - var(--ultimate-line, calc(1lh + 2 * var(--event-room)))) / -2);
	position: relative;
	margin-block: var(--over);
	color: var(--semantic-color-text-secondary);
	font-family: var(--semantic-font-family-code);
	font-size: var(--semantic-typography-ui-tertiary-font-size);
	line-height: 1.5;
}

.bar {
	display: flex;
	align-items: start;
	gap: 0.5rem;
	min-inline-size: 0;
	padding-block: var(--event-room);
}

.words {
	display: flex;
	flex: 1;
	align-items: start;
	gap: 0.5rem;
	min-inline-size: 0;
}

.fold {
	margin: 0;
	padding: 0;
	border: 0;
	background: none;
	color: inherit;
	font: inherit;
	text-align: start;
	cursor: pointer;
}

/* The whole head is the button; the way on from here lies over it. */
.fold::after {
	position: absolute;
	inset: 0;
	border-radius: var(--semantic-dimension-radius-small);
	content: "";
}

/* Its own colour, a little stronger. */
.head:has(.fold:hover) {
	color: var(--semantic-color-text-primary);
}

.fold:focus-visible {
	outline: none;
}

.fold:focus-visible::after {
	outline: 2px solid var(--semantic-color-focus-ring);
	outline-offset: 2px;
}

.bar > svg {
	transition: rotate var(--semantic-transition-feedback);
}

/* What it unfolds to stands near, below the whole head, also where it never folds. */
.head:not(:last-child) {
	margin-block-end: calc(var(--over) + var(--ultimate-gap-near, 0px));
}

.fold[aria-expanded="true"] ~ svg {
	rotate: 90deg;
}

:is(.bar, .words) > svg {
	flex: none;
	inline-size: 0.875rem;
	block-size: 0.875rem;
	margin-block-start: 0.125em;
}

.words > svg {
	color: var(--tone);
}

.headline {
	flex: 1;
	min-inline-size: 0;
}

.what {
	display: flex;
	flex-wrap: wrap;
	column-gap: 0.5rem;
	min-inline-size: 0;
}

.state {
	color: var(--tone);
}

.label {
	display: inline-flex;
	gap: 0.5rem;
	min-inline-size: 0;
}

.title {
	min-inline-size: 0;
	color: var(--semantic-color-text-primary);
}

.meta::before {
	content: "· " / "";
}

/* Folded, all of it on one line. The start of the words gives way first: with no room for a few of them they stand on a
 * second line, which is cut off. Then the label, and what happened last. */
.headline[data-line] {
	display: flex;
	flex-wrap: wrap;
	column-gap: 0.5rem;
	block-size: 1lh;
	overflow: hidden;

	& .what {
		flex: 0 1 auto;
		flex-wrap: nowrap;
		max-inline-size: 100%;
	}

	& :is(.state, .title, .start) {
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Whole beside a name, which is cut instead. */
	& .state:not(:only-child) {
		flex: none;
	}

	& .start {
		flex: 1 1 4rem;
		font-family: var(--semantic-font-family-ui);
	}
}

/* Why it failed, in line with the words above it: after the sign and its gap. */
.why {
	grid-column: 1 / -1;
	min-inline-size: 0;
	overflow: hidden;
	margin-block-start: calc(var(--event-room) * -1);
	padding: 0 0 var(--event-room) 1.375rem;
	font-family: var(--semantic-font-family-ui);
	text-overflow: ellipsis;
	white-space: nowrap;
}

.lead {
	white-space: pre-wrap;
}

.link {
	position: relative;
	z-index: 1;
	display: inline-flex;
	flex: none;
	align-items: center;
	gap: 0.25rem;
	margin: 0;
	padding: 0;
	border: 0;
	background: none;
	color: inherit;
	font: inherit;
	text-decoration: none;
	min-block-size: 1lh;
	white-space: nowrap;
	cursor: pointer;
}

.link:hover {
	color: var(--semantic-color-text-primary);
}

.link:focus-visible {
	border-radius: 0.125rem;
	outline: 2px solid var(--semantic-color-focus-ring);
	outline-offset: 2px;
}

.link svg {
	inline-size: 0.75rem;
	block-size: 0.75rem;
}

.body {
	/* Markdown in a section: as its words, not in the size of an answer. */
	--semantic-typography-prose-primary-font-family: var(--semantic-font-family-ui);
	--semantic-typography-prose-primary-font-size: var(--semantic-typography-ui-secondary-font-size);
	--semantic-typography-prose-primary-line-height: 1.625;
	--semantic-typography-code-primary: var(--semantic-typography-code-secondary);
	display: flex;
	flex-direction: column;
	gap: 0.375rem;
	padding: 0.625rem 0.75rem;
}

.body > .title {
	font-weight: 600;
}

.body p {
	margin: 0;
	font-size: inherit;
	line-height: inherit;
}

/* A report's headings: a part of the card, not a page. */
.body :is(h1, h2, h3, h4, h5, h6) {
	margin-block: 1.1em 0.3em;
	font-size: var(--semantic-typography-ui-secondary-font-size);
	font-weight: 600;
	line-height: 1.35;
	letter-spacing: -0.012em;
}

.body :is(h1, h2) {
	font-size: var(--semantic-typography-prose-primary-font-size);
}

/* A row of "section-card.tsx", in the head's size. Alone in the frame it needs no line above it. */
.output:first-child > * > :first-child {
	border-block-start: 0;
}

.output {
	color: var(--semantic-color-text-secondary);
	font-family: var(--semantic-font-family-code);
	font-size: var(--semantic-typography-ui-tertiary-font-size);
	line-height: 1.25rem;
}

.said {
	--semantic-typography-code-primary: var(--semantic-typography-code-secondary);
	padding: 0.625rem 0.75rem;
}

.code [data-code-snippet] {
	border: 1px solid color-mix(in oklab, var(--semantic-color-border-secondary) 80%, transparent);
	background: var(--u-terminal, var(--semantic-color-background-fill-secondary));
}

.code code {
	display: block;
	max-block-size: 20lh;
	overflow-y: auto;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}

/* In a message the bubble gives way to the section, as wide as the column. A plugin's name goes: the head says who
 * speaks; a person's stays. The time stands at the head's end: bubble, body and section share two columns, the time's as
 * wide as its words ("Yesterday 23:48"). On attributes of Pi Roam's own tests: without them, a section only stands in a
 * bubble again. */
:has(> * > [data-transcript-drawn] > .event) {
	grid-template-columns: minmax(0, 1fr);
}

:has(> [data-transcript-drawn] > .event) {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	gap: 0;
	inline-size: 100%;
	max-inline-size: none;
	padding: 0;
	background: none;
}

/* What stands beside the section takes that it is there as a value: a rule that ended below the \`:has()\` would have the
 * page styled anew with each element that comes in. The attribute twice below: as specific as with the \`:has()\`. */
:where([data-transcript-user] > *):has(> [data-transcript-drawn] > .event) {
	--ultimate-event: 1;
}

@container style(--ultimate-event: 1) {
	:is([data-transcript-user][data-transcript-user] > *) > * {
		grid-column: 1 / -1;
	}

	:is([data-transcript-user][data-transcript-user] > *) > :has(> time) {
		position: static;
		display: block;
		grid-row: 2;
		grid-column: 2;
		align-self: start;
		margin: 0 0 0 0.5rem;
		padding: 0;
	}

	/* It holds a line of an answer's size open there. */
	:is([data-transcript-user][data-transcript-user] > *) > :has(> time)::before {
		content: none;
	}

	/* That it is still queued stands near above it. */
	:is([data-transcript-user][data-transcript-user] > *) > :has(> [data-transcript-note]) {
		margin-block: calc((var(--ultimate-line, 1lh) - 1lh) / 2);
		padding-block-end: var(--ultimate-gap-near, 0px);
	}
}

:where([data-transcript-user] > *):has(> [data-transcript-drawn] > .event) > [data-transcript-sender="plugin"] {
	display: none;
}

[data-transcript-drawn]:has(> .event),
[data-transcript-drawn] > .event {
	display: grid;
	grid-row: 2;
	grid-column: 1 / -1;
	grid-template-columns: subgrid;
}

[data-transcript-drawn] > .event > * {
	grid-column: 1 / -1;
}

/* Its button reaches under the time. */
[data-transcript-drawn] > .event > .head {
	display: grid;
	grid-template-columns: subgrid;
}

:where([data-transcript-user] > *):has(> [data-transcript-drawn] > .event) > * > time {
	display: block;
	margin: calc((var(--ultimate-line, 1lh) - 1lh) / 2) 0;
	color: var(--semantic-color-text-secondary);
	font-family: var(--semantic-font-family-code);
	font-size: var(--semantic-typography-ui-tertiary-font-size);
	line-height: 1.5;
}

/* A long name leaves room for the words after it. */
@media (width >= 48rem) {
	.headline[data-line] > .what:has(> .title):not(:only-child) {
		max-inline-size: 60%;
	}
}

/* A finger's size. */
@media (width < 48rem) {
	.link > span {
		display: none;
	}

	/* No room for a finger beside the line's words: the way on comes with the rest. */
	.bar:has(> .fold[aria-expanded="false"]) > .link {
		display: none;
	}

	/* It may start a line of its own. */
	.meta::before {
		content: none;
	}

	.link svg {
		inline-size: 1rem;
		block-size: 1rem;
	}
}

@media (pointer: coarse) {
	/* As high as a finger, with the line's words in the middle. */
	.event,
	.head {
		--event-room: 0.8125rem;
	}

	.why {
		margin-block-start: -0.6875rem;
	}

	.link {
		justify-content: center;
		min-inline-size: 2.75rem;
		min-block-size: 2.75rem;
		margin: -0.8125rem -0.5rem;
	}
}

/* In the line the icon is enough. */
.bar > .link > span {
	display: none;
}
`,
);
