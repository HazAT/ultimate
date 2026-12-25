// One question of a card: its line, and while it is open its options, its scale or its field.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type ReactNode, type RefObject, useId, useState } from "react";
import { firstWords, unmarked } from "../shared/first-words.ts";
import styles from "./ask.module.css";
import { type Choice, choicesOf, keyOf, labelsOf, NO, numberOf, type Pick, YES } from "./card-state.ts";
import { Check, Up } from "./icons.tsx";
import { messages } from "./messages.ts";
import type { Question } from "./questions.ts";

/** What an agent wrote inside the card: Markdown in the card's own size. */
export const Words = ({ text }: { readonly text: string }) => (
	<div className={styles.markdown}>
		<Markdown breaks text={text} />
	</div>
);

/** An option's words without Markdown's marks, in the reader's language where they are ours; what was typed stays. */
export function useLabels() {
	const { t } = useMessages(messages);
	return (question: Question, label: string, custom = false) => {
		if (custom) return t("somethingElse");
		if (question.kind === "confirm" && (label === YES || label === NO)) return t(label === YES ? "yes" : "no");
		return question.options?.some((option) => option.label === label) ? unmarked(label) : label;
	};
}

export function Field(props: {
	readonly value: string;
	readonly label: string;
	readonly placeholder: string;
	readonly focus?: boolean;
	readonly disabled: boolean;
	readonly onChange: (value: string) => void;
	readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
	readonly field?: RefObject<HTMLTextAreaElement | null>;
	/** What its arrow does; left out: it has none. */
	readonly onSend?: () => void;
}) {
	const { value, label, placeholder, focus = false, disabled, onChange, onKeyDown, field, onSend } = props;
	const { t } = useMessages(messages);
	return (
		<span className={styles.box}>
			<textarea
				aria-label={label}
				// biome-ignore lint/a11y/noAutofocus: it appears because its option was chosen, to be typed in.
				autoFocus={focus}
				className={styles.field}
				disabled={disabled}
				maxLength={20_000}
				onChange={(event) => onChange(event.target.value)}
				onKeyDown={onKeyDown}
				placeholder={placeholder}
				ref={field}
				rows={1}
				value={value}
			/>
			{onSend === undefined ? null : (
				<button
					aria-label={t("fieldNext")}
					className={styles.up}
					disabled={disabled || value.trim() === ""}
					onClick={onSend}
					type="button"
				>
					<Up />
				</button>
			)}
		</span>
	);
}

export function QuestionItem(props: {
	readonly question: Question;
	readonly index: number;
	readonly pick: Pick | null | undefined;
	readonly current: boolean;
	readonly disabled: boolean;
	/** Whether the marks show their keys. */
	readonly hints: boolean;
	readonly onOpen: () => void;
	readonly onChoose: (choice: number) => void;
	readonly onText: (text: string) => void;
	readonly onFieldKey: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
	/** Goes on from its field. */
	readonly onDone: () => void;
}) {
	const { question, index, pick, current, disabled, hints, onOpen, onChoose, onText, onFieldKey, onDone } = props;
	const { t } = useMessages(messages);
	const labelOf = useLabels();
	const id = useId();
	const list = choicesOf(question);
	const words = labelsOf(question, pick).map((label) => labelOf(question, label));
	const number = numberOf(question, index);
	const asked = firstWords(question.text);
	const keys =
		question.kind === "scale" || pick?.other ? [] : (pick?.chosen ?? []).flatMap((at) => list[at]?.key ?? []);
	const field = (placeholder: string, focus = false) => (
		<Field
			disabled={disabled}
			focus={focus}
			label={t("answerTo", asked)}
			onChange={onText}
			onKeyDown={onFieldKey}
			onSend={onDone}
			placeholder={placeholder}
			value={pick?.text ?? ""}
		/>
	);
	return (
		<fieldset className={styles.question} data-current={current ? "" : undefined} disabled={disabled}>
			<legend className={styles.hidden}>{asked}</legend>
			<div className={styles.line}>
				<button
					aria-controls={id}
					aria-expanded={current}
					aria-label={`${number}. ${asked}`}
					className={styles.number}
					data-answered={words.length > 0 ? "" : undefined}
					onClick={onOpen}
					tabIndex={current ? -1 : 0}
					type="button"
				>
					{words.length > 0 && !current ? <Check /> : number}
				</button>
				<div className={styles.text}>{current ? <Words text={question.text} /> : asked}</div>
				{!current && words.length > 0 ? (
					<span className={styles.given}>
						<span className={styles.tag}>
							{number}
							{keys.join(",")}
						</span>
						<span className={styles.words}>{words.join(", ")}</span>
					</span>
				) : null}
				{current && question.kind === "multi" ? <span className={styles.any}>{t("pickAny")}</span> : null}
			</div>
			<div className={styles.fold} id={id}>
				<div className={styles.folded} inert={!current}>
					<div className={styles.inside}>
						{question.kind === "text" ? (
							field(question.placeholder ?? t("yourAnswer"))
						) : question.kind === "scale" ? (
							<Scale
								disabled={disabled}
								list={list}
								onChoose={onChoose}
								question={question}
								value={pick?.chosen[0]}
							/>
						) : (
							<Options
								disabled={disabled}
								field={() => field(t("yourAnswer"), true)}
								hints={hints}
								list={list}
								onChoose={onChoose}
								pick={pick}
								question={question}
							/>
						)}
					</div>
				</div>
			</div>
		</fieldset>
	);
}

function Options(props: {
	readonly question: Question;
	readonly list: readonly Choice[];
	readonly pick: Pick | null | undefined;
	readonly disabled: boolean;
	readonly hints: boolean;
	readonly onChoose: (choice: number) => void;
	readonly field: () => ReactNode;
}) {
	const { question, list, pick, disabled, hints, onChoose, field } = props;
	const { t } = useMessages(messages);
	const labelOf = useLabels();
	const id = useId();
	/** The option last looked at, whose preview shows. */
	const [active, setActive] = useState<number>();
	const multi = question.kind === "multi";
	const shown =
		list[
			active ??
				pick?.chosen[0] ??
				Math.max(
					0,
					list.findIndex(({ recommended }) => recommended),
				)
		];
	const options = (
		<div className={styles.options} data-confirm={question.kind === "confirm" ? "" : undefined}>
			{list.map((choice, at) => {
				const chosen = choice.custom ? pick?.other === true : pick?.chosen.includes(at) === true;
				const look = () => {
					if (!choice.custom) setActive(at);
				};
				return (
					<div
						className={styles.option}
						data-chosen={chosen ? "" : undefined}
						data-custom={choice.custom ? "" : undefined}
						data-pick={choice.recommended ? "" : undefined}
						data-ultimate-key=""
						// biome-ignore lint/suspicious/noArrayIndexKey: a question's options never change.
						key={at}
						onPointerEnter={look}
					>
						<div className={styles.choice}>
							<button
								aria-describedby={choice.detail === undefined ? undefined : `${id}-${at}`}
								aria-label={labelOf(question, choice.label, choice.custom)}
								aria-pressed={chosen}
								className={styles.mark}
								data-multi={multi ? "" : undefined}
								disabled={disabled}
								onClick={() => onChoose(at)}
								onFocus={look}
								type="button"
							>
								<span aria-hidden="true">{chosen ? <Check /> : hints ? keyOf(question, at) : null}</span>
							</button>
							<div className={styles.said}>
								<div className={styles.label}>
									<span>{labelOf(question, choice.label, choice.custom)}</span>
									{choice.recommended ? <span className={styles.pick}>{t("myPick")}</span> : null}
								</div>
								{choice.detail === undefined ? null : (
									<div className={styles.detail} id={`${id}-${at}`}>
										<Words text={choice.detail} />
									</div>
								)}
							</div>
						</div>
						{choice.custom && chosen ? <div className={styles.other}>{field()}</div> : null}
					</div>
				);
			})}
		</div>
	);
	if (!list.some(({ preview }) => preview)) return options;
	return (
		<div className={styles.beside}>
			{options}
			<div className={styles.previews}>
				<div className={styles.preview}>
					<div className={styles.previewHead}>
						{t("preview")} · {shown === undefined ? "" : labelOf(question, shown.label, shown.custom)}
					</div>
					{/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it. */}
					<section aria-label={t("preview")} className={styles.previewBody} tabIndex={0}>
						{shown?.preview ? (
							<Markdown text={shown.preview} />
						) : (
							<span className={styles.quiet}>{t("noPreview")}</span>
						)}
					</section>
				</div>
			</div>
		</div>
	);
}

function Scale(props: {
	readonly question: Question;
	readonly list: readonly Choice[];
	readonly value: number | undefined;
	readonly disabled: boolean;
	readonly onChoose: (choice: number) => void;
}) {
	const { question, list, value = -1, disabled, onChoose } = props;
	const { low, high } = question.scale ?? {};
	return (
		<div>
			<div className={styles.scale}>
				{list.map(({ label }, at) => (
					<button
						aria-label={[label, at === 0 ? low : undefined, at === list.length - 1 ? high : undefined]
							.filter(Boolean)
							.join(", ")}
						aria-pressed={value === at}
						className={styles.step}
						data-below={at <= value ? "" : undefined}
						data-ultimate-key=""
						disabled={disabled}
						key={label}
						onClick={() => onChoose(at)}
						style={{ transitionDelay: at <= value ? `${at * 20}ms` : undefined }}
						type="button"
					>
						{label}
					</button>
				))}
			</div>
			{low || high ? (
				<div aria-hidden="true" className={styles.ends}>
					<span>{low}</span>
					<span>{high}</span>
				</div>
			) : null}
		</div>
	);
}
