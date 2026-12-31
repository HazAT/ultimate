// What our settings pages share: a strip that says whose set it is, one line of what the page is for with the rest behind a
// "?" key, and tables of a group's rows, each with its sign, who it is, its value and a mark of where that is set. Pi Roam
// draws the head of a thing's page; this is all that stands under it.
import { type ComponentType, type ReactNode, useState } from "react";
import { css, sheet } from "./sheet.ts";

const s = sheet(
	"settings-look",
	css`
.page {
	display: flex;
	flex-direction: column;
	gap: 20px;
	padding-block: 12px;
}

.strip {
	display: flex;
	flex-wrap: wrap;
	align-items: baseline;
	gap: 2px 8px;
	padding: 8px 10px;
	line-height: 1.5;
	border: 1px solid var(--semantic-color-border-secondary);
	border-radius: var(--semantic-dimension-radius-small);
	color: var(--semantic-color-text-secondary);
	font-size: var(--semantic-typography-ui-secondary-font-size);
}

.strip > :nth-child(2) {
	flex: 1 1 12rem;
}

.strip b {
	color: var(--semantic-color-text-primary);
	font-weight: 600;
}

.square {
	flex: none;
	inline-size: 8px;
	block-size: 8px;
	border-radius: 2px;
	background: color-mix(in oklab, var(--semantic-color-text-secondary) 60%, transparent);
}

.strip[data-own] .square {
	background: var(--u-brand);
}

.count {
	flex: none;
	margin-inline-start: auto;
	font: var(--semantic-typography-ui-tertiary);
	font-family: var(--semantic-font-family-code);
	white-space: nowrap;
}

.intro {
	display: flex;
	align-items: start;
	gap: 8px;
	padding-inline: 6px;
	color: var(--semantic-color-text-secondary);
	font-size: var(--semantic-typography-ui-secondary-font-size);
	line-height: 1.5;
}

.intro > p {
	flex: 1;
	margin: 0;
	padding-block-start: 2px;
}

.why {
	display: inline-grid;
	flex: none;
	place-items: center;
	inline-size: 24px;
	block-size: 24px;
	padding: 0;
	border: 1px solid var(--semantic-color-border-secondary);
	border-radius: var(--semantic-dimension-radius-small);
	background: var(--u-secondary);
	color: var(--semantic-color-text-primary);
	font: 600 var(--semantic-typography-ui-tertiary-font-size) / 1 var(--semantic-font-family-code);
	cursor: pointer;
}

.why:hover {
	background: color-mix(in oklab, var(--u-secondary) 70%, var(--semantic-color-text-primary));
}

.why[aria-pressed="true"] {
	border-color: color-mix(in oklab, var(--u-brand) 40%, transparent);
	background: color-mix(in oklab, var(--u-brand) 14%, transparent);
	color: var(--u-brand);
}

.notes {
	display: flex;
	flex-direction: column;
	gap: 6px;
	margin: -12px 0 0;
	padding: 10px 12px 10px 28px;
	border: 1px solid var(--semantic-color-border-secondary);
	border-radius: var(--semantic-dimension-radius-small);
	background: var(--u-card);
	color: var(--semantic-color-text-secondary);
	font-size: var(--semantic-typography-ui-secondary-font-size);
	line-height: 1.5;
}

.group {
	display: flex;
	flex-direction: column;
}

.head {
	margin: 0;
	display: flex;
	align-items: baseline;
	gap: 8px;
	padding: 0 6px 6px;
	color: var(--semantic-color-text-primary);
	font-size: var(--semantic-typography-ui-secondary-font-size);
	font-weight: 600;
}

.head small {
	color: var(--semantic-color-text-secondary);
	font: var(--semantic-typography-ui-tertiary);
	font-family: var(--semantic-font-family-code);
}

.table {
	container-type: inline-size;
	margin: 0;
	padding: 0;
	border: 1px solid var(--semantic-color-border-secondary);
	border-radius: var(--semantic-dimension-radius-small);
	list-style: none;
}

/* Pi Roam's own rows in the same box: its list's lines above and below give way to the box's. */
.boxed > ul {
	border: 1px solid var(--semantic-color-border-secondary);
	border-radius: var(--semantic-dimension-radius-small);
}

.boxed > ul > li:last-child {
	border-block-end: 0;
}

/* Sign, who, value, where it is set. A row without a value or a mark leaves their columns out. */
.row {
	display: grid;
	grid-template-columns: 24px minmax(9rem, 1fr) minmax(0, 2fr) 7rem;
	align-items: center;
	column-gap: 12px;
	min-block-size: 48px;
	padding: 4px 10px;
}

.row[data-columns="end"] {
	grid-template-columns: 24px minmax(0, 1fr) auto auto;
}

/* A second value beside the picker, in a column of its own: a model's speed. */
.row[data-columns="aside"] {
	grid-template-columns: 24px minmax(9rem, 1fr) minmax(0, 2fr) 6rem 7rem;
}

.aside {
	display: flex;
	min-inline-size: 0;
}

.th .aside {
	padding-inline: 8px;
}

/* A key that steps through a value's few choices; taken (not the first), in Ultimate's colour. */
.step {
	min-block-size: 24px;
	padding: 0 8px;
	border: 1px solid var(--semantic-color-border-secondary);
	border-radius: var(--semantic-dimension-radius-small);
	background: var(--u-secondary);
	color: var(--semantic-color-text-secondary);
	font: var(--semantic-typography-ui-tertiary);
	white-space: nowrap;
	cursor: pointer;
}

.step:hover {
	background: color-mix(in oklab, var(--u-secondary) 70%, var(--semantic-color-text-primary));
}

.step[aria-pressed="true"] {
	border-color: color-mix(in oklab, var(--u-brand) 40%, transparent);
	background: color-mix(in oklab, var(--u-brand) 14%, transparent);
	color: var(--u-brand);
}

.step[aria-pressed="true"]:hover {
	background: color-mix(in oklab, var(--u-brand) 24%, transparent);
}

.step:disabled {
	cursor: default;
}

.th {
	min-block-size: 28px;
	padding-block: 0;
	background: var(--u-card);
	color: var(--semantic-color-text-secondary);
	font: var(--semantic-typography-ui-tertiary);
	font-family: var(--semantic-font-family-code);
}

.th > :last-child {
	justify-self: end;
}

.sign {
	display: grid;
	place-items: center;
	inline-size: 24px;
	block-size: 24px;
	border-radius: var(--semantic-dimension-radius-small);
	background: var(--u-secondary);
	color: var(--semantic-color-text-secondary);
}

.sign svg {
	inline-size: 14px;
	block-size: 14px;
}

.sign[data-whole] {
	background: none;
}

.sign[data-whole] svg {
	inline-size: 24px;
	block-size: 24px;
}

.who {
	display: flex;
	flex-direction: column;
	min-inline-size: 0;
}

.name {
	color: var(--semantic-color-text-primary);
	font-size: var(--semantic-typography-ui-secondary-font-size);
}

.line {
	overflow: hidden;
	color: var(--semantic-color-text-secondary);
	font: var(--semantic-typography-ui-tertiary);
	font-family: var(--semantic-font-family-code);
	text-overflow: ellipsis;
	white-space: nowrap;
}

/* The model, and the thinking beside it, in two columns that line up from row to row. */
.pick {
	display: grid;
	grid-template-columns: minmax(0, 1fr) 5.5rem;
	align-items: center;
	gap: 6px;
	min-inline-size: 0;
}

.pick > * {
	min-inline-size: 0;
}

.row:not(.th) .pick button {
	max-inline-size: 100%;
	box-shadow: inset 0 0 0 1px var(--semantic-color-border-secondary);
}

.row:not(.th) .pick button:hover {
	box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--u-brand) 40%, var(--semantic-color-border-secondary));
}

.th .pick {
	padding-inline: 8px;
}

.mark {
	display: flex;
	align-items: center;
	justify-self: end;
	gap: 6px;
	color: var(--semantic-color-text-secondary);
	font: var(--semantic-typography-ui-tertiary);
	font-family: var(--semantic-font-family-code);
	white-space: nowrap;
}

.mark::before {
	inline-size: 6px;
	block-size: 6px;
	border-radius: 1px;
	background: currentColor;
	content: "";
	opacity: 0.6;
}

.mark:is([data-set="changed"], [data-set="none"])::before {
	opacity: 1;
}

.mark[data-set="changed"] {
	color: var(--u-brand);
}

.mark[data-set="none"] {
	color: var(--u-warning);
}

/* Words in a table, under its rows or for none: grey, a sign before them where one is given. */
.note {
	display: flex;
	align-items: start;
	gap: 8px;
	padding: 10px;
	color: var(--semantic-color-text-secondary);
	font-size: var(--semantic-typography-ui-secondary-font-size);
	line-height: 1.5;
}

.note svg {
	flex: none;
	inline-size: 14px;
	block-size: 14px;
	margin-block-start: 3px;
}

:is(.row, .note) + :is(.row, .note) {
	border-block-start: 1px solid var(--semantic-color-border-secondary);
}

/* A table with a second value, too narrow for it (a phone, a settings pane): two lines a row, who and the mark, then the value
 * and the second one; no header. */
@container (width < 40rem) {
	.row[data-columns="aside"] {
		grid-template-columns: 24px minmax(0, 1fr) auto 6rem;
		grid-template-rows: auto auto;
		row-gap: 4px;
		padding-block: 8px;
	}

	.row[data-columns="aside"] > .pick {
		grid-row: 2;
		grid-column: 2 / 4;
		grid-template-columns: minmax(0, 1fr) auto;
	}

	.row[data-columns="aside"] > .aside {
		grid-row: 2;
		grid-column: 4;
		justify-content: end;
	}

	.row[data-columns="aside"] > .mark {
		grid-row: 1;
		grid-column: 3 / 5;
	}

	.th[data-columns="aside"] {
		display: none;
	}

	.th[data-columns="aside"] + .row {
		border-block-start: 0;
	}
}

/* A phone: two lines a row, who and the mark, then the value; no header. */
@media (width < 48rem) {
	.row {
		grid-template-columns: 24px minmax(0, 1fr) auto;
		grid-template-rows: auto auto;
		row-gap: 4px;
		padding-block: 8px;
	}

	.row > .pick {
		grid-row: 2;
		grid-column: 2 / 4;
		grid-template-columns: minmax(0, 1fr) auto;
	}

	.row > .mark {
		grid-row: 1;
		grid-column: 3;
	}

	.row[data-columns="end"] {
		grid-template-columns: 24px minmax(0, 1fr) auto auto;
		grid-template-rows: auto;
	}

	.th {
		display: none;
	}

	.th + .row {
		border-block-start: 0;
	}
}
`,
);

export function Page({ children }: { readonly children: ReactNode }) {
	return <div className={s.page}>{children}</div>;
}

/** Whose set this is: a project's own, in Ultimate's colour, or the whole Pi's; `count`, how much differs, at its end. */
export function Strip({
	own,
	title,
	line,
	count,
}: {
	readonly own: boolean;
	readonly title: string;
	readonly line: string;
	readonly count?: string | undefined;
}) {
	return (
		<div className={s.strip} data-own={own ? "" : undefined} data-settings-strip="">
			<span className={s.square} />
			<span>
				<b>{title}</b> · {line}
			</span>
			{count === undefined ? null : <span className={s.count}>{count}</span>}
		</div>
	);
}

/** One line of what the page is for; the "?" key unfolds the rest beneath it. */
export function Intro({
	line,
	notes,
	label,
}: {
	readonly line: string;
	readonly notes: readonly ReactNode[];
	/** The key's name for who can't see it: "How this applies". */
	readonly label: string;
}) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<div className={s.intro}>
				<p>{line}</p>
				{notes.length === 0 ? null : (
					<button
						aria-label={label}
						aria-pressed={open}
						className={s.why}
						data-settings-why=""
						data-ultimate-key=""
						onClick={() => setOpen(!open)}
						title={label}
						type="button"
					>
						?
					</button>
				)}
			</div>
			{open ? (
				<ul className={s.notes} data-settings-notes="">
					{notes.map((note, at) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: the notes are fixed words, in a fixed order.
						<li key={at}>{note}</li>
					))}
				</ul>
			) : null}
		</>
	);
}

/** A group: its name and a quiet count, its rows in a box, and over them the columns' names, where they are given. */
export function Table({
	title,
	hint,
	columns,
	children,
	data,
}: {
	readonly title: ReactNode;
	readonly hint?: ReactNode;
	/** Who, value (model and thinking), the rows' `aside` where they have one, where it is set; left out on a phone. */
	readonly columns?: {
		readonly who: string;
		readonly value: readonly string[];
		readonly aside?: string;
		readonly set: string;
	};
	readonly children: ReactNode;
	readonly data?: Readonly<Record<`data-${string}`, string>>;
}) {
	return (
		<section className={s.group} {...data}>
			<h3 className={s.head}>
				{title}
				{hint === undefined ? null : <small>{hint}</small>}
			</h3>
			<ul className={s.table}>
				{columns === undefined ? null : (
					<li
						aria-hidden
						className={`${s.row} ${s.th}`}
						data-columns={columns.aside === undefined ? undefined : "aside"}
					>
						<span />
						<span>{columns.who}</span>
						<span className={s.pick}>
							{columns.value.map((each) => (
								<span key={each}>{each}</span>
							))}
						</span>
						{columns.aside === undefined ? null : <span className={s.aside}>{columns.aside}</span>}
						<span>{columns.set}</span>
					</li>
				)}
				{children}
			</ul>
		</section>
	);
}

/** A group of Pi Roam's own rows (`RowList` and its rows), under a head and in a box as a table's. */
export function Group({
	title,
	hint,
	children,
}: {
	readonly title: ReactNode;
	readonly hint?: ReactNode;
	readonly children: ReactNode;
}) {
	return (
		<section className={s.group}>
			<h3 className={s.head}>
				{title}
				{hint === undefined ? null : <small>{hint}</small>}
			</h3>
			<div className={s.boxed}>{children}</div>
		</section>
	);
}

/** Words in a table: what it holds, where it holds none, or what is wrong with one of its rows. */
export function Line({
	Icon,
	children,
	data,
}: {
	readonly Icon?: ComponentType;
	readonly children: ReactNode;
	readonly data?: Readonly<Record<`data-${string}`, string>>;
}) {
	return (
		<li className={s.note} {...data}>
			{Icon === undefined ? null : <Icon />}
			<span>{children}</span>
		</li>
	);
}

/** Where a value is set: `pi` as the whole Pi has it (grey), `changed` here and not so (purple), `none` nothing (amber). */
export type SetAt = "pi" | "changed" | "none";

/**
 * A row of a table: its sign, its name with a line in mono, then `value` (a picker in its column), `aside` (a second value
 * in a column of its own, where the table has one) and `set`, where it is set; or `set` and `end` at its end, as a switch.
 */
export function Row({
	Sign,
	whole = false,
	name,
	line,
	value,
	aside,
	set,
	end,
	data,
}: {
	readonly Sign: ComponentType;
	/** The sign is a whole tile of its own, as Ultimate's mark: no grey box around it. */
	readonly whole?: boolean;
	readonly name: ReactNode;
	readonly line?: ReactNode;
	readonly value?: ReactNode;
	/** `null`: the table has the column, and this row nothing in it. */
	readonly aside?: ReactNode;
	readonly set?: { readonly at: SetAt; readonly text: string };
	readonly end?: ReactNode;
	readonly data?: Readonly<Record<`data-${string}`, string>>;
}) {
	return (
		<li
			className={s.row}
			data-columns={end !== undefined ? "end" : aside !== undefined ? "aside" : undefined}
			{...data}
		>
			<span className={s.sign} data-whole={whole ? "" : undefined}>
				<Sign />
			</span>
			<span className={s.who}>
				<span className={s.name}>{name}</span>
				{line === undefined ? null : <span className={s.line}>{line}</span>}
			</span>
			{end === undefined ? <span className={s.pick}>{value}</span> : null}
			{aside === undefined ? null : <span className={s.aside}>{aside}</span>}
			{set === undefined ? (
				<span />
			) : (
				<span className={s.mark} data-set={set.at}>
					{set.text}
				</span>
			)}
			{end}
		</li>
	);
}

/**
 * A key that steps through `choices` (two or three), showing the one taken; the first is the plain one, the others stay
 * down. `title` says what is taken and what a press takes. None: read only.
 */
export function Step<T extends string>({
	choices,
	value,
	label,
	title,
	onChange,
	data,
}: {
	readonly choices: readonly T[];
	readonly value: T;
	readonly label: (choice: T) => string;
	readonly title: (now: T, next: T) => string;
	readonly onChange: ((next: T) => void) | undefined;
	readonly data?: Readonly<Record<`data-${string}`, string>>;
}) {
	const next = choices[(choices.indexOf(value) + 1) % choices.length]!;
	return (
		<button
			aria-pressed={value !== choices[0]}
			className={s.step}
			data-ultimate-key=""
			disabled={onChange === undefined}
			onClick={onChange && (() => onChange(next))}
			title={title(value, next)}
			type="button"
			{...data}
		>
			{label(value)}
		</button>
	);
}
