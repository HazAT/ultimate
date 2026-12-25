// Something that happened, in the transcript: what a plugin tells a session, or what an agent did with it. It starts folded
// to one line, always, and what failed to a second one with the start of why; a press unfolds the rest in a frame below.
// A card of rows, as the handoff, is `section-card.tsx`; a command's output is a row of it.
import { CodeSnippet } from "@earendil-works/elanor-react";
import { Children, type ComponentType, type ReactNode, useId, useState } from "react";
import styles from "./event-card.module.css";
import { unmarked } from "./first-words.ts";
import { Alert, Check, Chevron, Cross } from "./icons.tsx";
import { inPlace } from "./in-place.ts";
import { Section } from "./section-card.tsx";

export type Tone = "positive" | "negative" | "warning" | "link" | "neutral";

export function EventCard(props: {
	readonly tone: Tone;
	/** Left out: the tone's own sign; `null`: none, where the label brings one. */
	readonly Icon?: ComponentType | null;
	/** What it is or what happened, in the tone's colour. */
	readonly state: string;
	/** The short name of what it is about: the line then leaves the title to what it unfolds. */
	readonly label?: ReactNode;
	/** What it is about. */
	readonly title?: ReactNode;
	/** What else the head says, quietly: a commit, how it stands. */
	readonly meta?: ReactNode;
	/** The one way on from here, at the head's end (`eventLink`). */
	readonly action?: ReactNode;
	/** What matters most: the folded line says its start, that of a failure or warning a second line. */
	readonly lead?: {
		readonly text: string;
		/** Its start as the folded line says it, where that isn't `text` itself. */
		readonly line?: string;
		/** The same unfolded, over `children`; left out: a paragraph. */
		readonly full?: ReactNode;
	};
	readonly children?: ReactNode;
	/** Never folds, as a landing under way. */
	readonly always?: boolean;
	/** A command's output, a row that unfolds; empty: none. */
	readonly output?: { readonly label: string; readonly text: string; readonly open?: boolean };
	/** The plugin's own attributes, for its tests. */
	readonly data?: Readonly<Record<`data-${string}`, string>>;
}) {
	const {
		tone,
		Icon = SIGNS[tone],
		state,
		label,
		title,
		meta,
		action,
		children,
		always = false,
		output,
		data,
	} = props;
	const said = output?.text.trim() ?? "";
	const lead = props.lead?.text.trim() ?? "";
	const line = props.lead?.line ?? lead;
	const [unfolded, setUnfolded] = useState(false);
	const rest = useId();
	const more = Children.toArray(children).length > 0;
	const folds = !always && (more || said !== "" || lead !== "" || Boolean(label && title));
	const open = always || (folds && unfolded);
	const { full = <p className={styles.lead}>{lead}</p> } = props.lead ?? {};
	const heading = folds && title ? <p className={styles.title}>{title}</p> : null;
	return (
		<section className={styles.event} data-tone={tone} data-ultimate-event={open ? "open" : "line"} {...data}>
			<EventHead
				action={action}
				controls={open ? rest : undefined}
				Icon={Icon}
				label={label}
				line={open ? "" : line}
				meta={meta}
				onFold={folds ? () => setUnfolded(!open) : undefined}
				open={open}
				state={state}
				title={open && folds ? undefined : title}
				under={tone === "negative" || tone === "warning"}
			/>
			{open && (heading || more || said !== "" || lead !== "") ? (
				<div className={styles.rest} id={rest}>
					{heading || more || (lead !== "" && full !== null) ? (
						<div className={styles.body}>
							{heading}
							{lead === "" ? null : full}
							{children}
						</div>
					) : null}
					{output === undefined || said === "" ? null : (
						<div className={styles.output}>
							<Section label={output.label} open={output.open ?? false}>
								<div className={styles.said}>
									<EventCode>{said}</EventCode>
								</div>
							</Section>
						</div>
					)}
				</div>
			) : null}
		</section>
	);
}

/** A card's head, the whole of it a button where the card folds. */
export function EventHead(props: {
	readonly Icon: ComponentType | null;
	readonly state?: string;
	readonly label?: ReactNode;
	readonly title?: ReactNode;
	readonly meta?: ReactNode;
	readonly action?: ReactNode;
	/** What the folded head says of the rest; empty: none. */
	readonly line: string;
	/** `line` stands below the others, as wide as the card. */
	readonly under: boolean;
	readonly open: boolean;
	/** The id of what it unfolds. */
	readonly controls: string | undefined;
	/** Folds or unfolds; none: the card doesn't. */
	readonly onFold: (() => void) | undefined;
}) {
	const { Icon, state, label, title, meta, action, line, under, open, controls, onFold } = props;
	const why = useId();
	const isLine = onFold !== undefined && !open;
	const start = unmarked(line.slice(0, LINE));
	const beside = under ? "" : start;
	// Beside words of its own, a title without a label is the name of what it is about.
	const named = !label && beside !== "";
	const words = (
		<>
			{Icon === null ? null : <Icon />}
			<span className={styles.headline} data-line={isLine ? "" : undefined}>
				<span className={styles.what}>
					{state ? <span className={styles.state}>{state}</span> : null}
					{label ? <span className={styles.label}>{label}</span> : null}
					{title && (named || !isLine) ? <span className={styles.title}>{title}</span> : null}
					{meta && !isLine ? <span className={styles.meta}>{meta}</span> : null}
				</span>
				{isLine && (beside !== "" || meta || title) ? (
					<span className={styles.start}>
						{beside !== "" ? (
							beside
						) : (
							<>
								{title}
								{meta && title ? " · " : null}
								{meta}
							</>
						)}
					</span>
				) : null}
			</span>
		</>
	);
	return (
		<header className={styles.head}>
			<div className={styles.bar}>
				{onFold === undefined ? (
					<div className={styles.words}>{words}</div>
				) : (
					<button
						aria-controls={controls}
						aria-describedby={under && start !== "" ? why : undefined}
						aria-expanded={open}
						className={`${styles.words} ${styles.fold}`}
						onClick={(event) => inPlace(event, onFold)}
						type="button"
					>
						{words}
					</button>
				)}
				{action}
				{onFold === undefined ? null : <Chevron />}
			</div>
			{under && start !== "" ? (
				<div className={styles.why} id={why}>
					{start}
				</div>
			) : null}
		</header>
	);
}

/** More than fits on a line. */
const LINE = 300;

const SIGNS = { positive: Check, negative: Cross, warning: Alert, link: Chevron, neutral: Chevron } as const;

/** The class of what a card unfolds to: Markdown in the card's own size. */
export const eventBody = styles.body!;

/** The class of a link or button in the head: an icon, then its words in a `span`, which only a wide popup shows. */
export const eventLink = styles.link!;

/** A command or its output: every line whole, a long one scrolls in its own box. */
export const EventCode = ({ children }: { readonly children: ReactNode }) => (
	<div className={styles.code}>
		<CodeSnippet>{children}</CodeSnippet>
	</div>
);
