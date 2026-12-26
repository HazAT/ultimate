// A field of the card that takes free words, and what the chat's message box takes besides: files pasted, dropped or
// picked, and mentions. Pi Roam's own `Composer` hands its text to nobody before it is sent, so this is Elanor's, which
// that one is made of, with Pi Roam's uploads (`uploads.tsx`) and mentions (`mention-list.tsx`).
import { Composer, type ComposerActions, Chip as Pill } from "@earendil-works/elanor-react";
import { checkValue } from "@earendil-works/pi-roam/v1";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import { UploadFileIcon, useMessages, useRegistry } from "@earendil-works/pi-roam/v1/web";
import {
	type ChipTooltipProps,
	droppedMentions,
	type MentionChip,
	type MentionParts,
	MentionTypes,
	pastedMentionParts,
} from "@earendil-works/pi-roam/v1/web/mentions";
import {
	cloneElement,
	createContext,
	type KeyboardEvent,
	type ReactElement,
	type RefObject,
	use,
	useEffect,
	useRef,
} from "react";
import styles from "./ask.module.css";
import type { AskId } from "./contract.ts";
import { type Chip, chipOf, isMention, saidOf, type Typed, useFiles } from "./files.ts";
import { Clip, Up } from "./icons.tsx";
import { MentionList } from "./mention-list.tsx";
import { messages } from "./messages.ts";
import type { Mention, Said } from "./said.ts";

/** Whose fields these are: the question, and where its agent works. */
export const FieldPlace = createContext<{ readonly ask: AskId; readonly where: MentionWhere } | null>(null);

export type FieldActions = ComposerActions<Chip>;
/** The most a field takes. */
const LONGEST = 20_000;

const chips = (parts: MentionParts): Typed =>
	// What a mention names came as JSON.
	parts.map((part) => (typeof part === "string" ? part : chipOf(part as unknown as Mention)));
const asText = (value: Typed) => value.map((part) => (typeof part === "string" ? part : `@${part.label}`)).join("");
const drawn = (chip: Chip) => <Drawn chip={chip} />;

export function Field(props: {
	/** Which of the card's fields it is. */
	readonly name: string;
	readonly said: Said;
	readonly label: string;
	readonly placeholder: string;
	readonly focus?: boolean;
	readonly disabled: boolean;
	readonly onChange: (said: Said) => void;
	readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
	readonly actions?: RefObject<FieldActions | null>;
	/** What its arrow does; left out: it has none. */
	readonly onSend?: () => void;
}) {
	const { name, said, label, placeholder, focus = false, disabled, onChange, onKeyDown, onSend } = props;
	const { t } = useMessages(messages);
	const { ask, where } = use(FieldPlace)!;
	const files = useFiles(ask);
	const own = useRef<FieldActions>(null);
	const actions = props.actions ?? own;
	const value = files.shown(name, said);
	const takes = files.takes();
	// biome-ignore lint/correctness/useExhaustiveDependencies: it appears because its option was chosen, to be typed in.
	useEffect(() => {
		if (focus) actions.current?.focus();
	}, []);
	return (
		<Composer.Root<Chip>
			actionsRef={actions}
			chipDeletion={(chip) => (chip.kind === "mention" ? "revert" : "whole")}
			disabled={disabled}
			getChipDescription={() => t("fileOrName")}
			getPastedValue={(text, { event }) => {
				const copied = event.clipboardData === null ? undefined : pastedMentionParts(event.clipboardData);
				return copied === undefined ? [text.slice(0, Math.max(0, LONGEST - said.text.length))] : chips(copied);
			}}
			historyKey={`${ask}:${name}`}
			onAttach={
				takes
					? (picked, { insert }) => {
							const added = files.add(name, picked);
							if (added.length > 0) insert(added.flatMap((chip, at) => (at === 0 ? [chip] : [" ", chip])));
						}
					: undefined
			}
			onValueChange={(next, details) => {
				const { text } = saidOf(next);
				if (text.length > LONGEST && text.length > said.text.length) details.cancel();
				else files.edit(name, next, onChange);
			}}
			renderChip={drawn}
			submitShortcut="mod-enter"
			toText={asText}
			value={value}
		>
			<Composer.InputGroup
				className={styles.box}
				onDropCapture={(event) => {
					const dropped = disabled ? undefined : droppedMentions(event.dataTransfer);
					if (dropped === undefined) return;
					event.preventDefault();
					event.stopPropagation();
					actions.current?.insert(chips(dropped.mentions), { space: true });
				}}
			>
				<Composer.Prompt
					aria-label={label}
					className={styles.field}
					data-ask-field={name}
					maxRows={9}
					onKeyDown={(event) => {
						// An input method's keys are its own, and an open list takes Enter, Escape and the arrows first.
						if (event.nativeEvent.isComposing || event.keyCode === 229) return;
						if (!event.currentTarget.hasAttribute("data-popup-open")) onKeyDown(event);
					}}
					placeholder={placeholder}
				/>
				{takes ? (
					<Composer.Attach aria-label={t("attach")} className={styles.attach} multiple title={t("attach")}>
						<Clip />
					</Composer.Attach>
				) : null}
				{onSend === undefined ? null : (
					<button
						aria-label={t("fieldNext")}
						className={styles.up}
						disabled={disabled || asText(value).trim() === ""}
						onClick={onSend}
						type="button"
					>
						<Up />
					</button>
				)}
			</Composer.InputGroup>
			<MentionList where={where} />
		</Composer.Root>
	);
}

/** Whether the caret stands at the very start or end of `field`. */
export function caretAt(field: HTMLElement, end: boolean): boolean {
	const selection = getSelection();
	const { anchorNode, anchorOffset = 0 } = selection ?? {};
	if (!selection?.isCollapsed || !anchorNode || !field.contains(anchorNode)) return false;
	const beside = document.createRange();
	beside.selectNodeContents(field);
	if (end) beside.setStart(anchorNode, anchorOffset);
	else beside.setEnd(anchorNode, anchorOffset);
	return beside.toString() === "" && beside.cloneContents().querySelector("[data-chip-id]") === null;
}

function Drawn({ chip }: { readonly chip: Chip }) {
	return isMention(chip) ? <Named chip={chip} /> : <OnItsWay id={chip.id} label={chip.label} />;
}

/** A mention as the chat's message box draws it. */
function Named({ chip: { type, subject, label } }: { readonly chip: MentionChip }) {
	const { where } = use(FieldPlace)!;
	const entry = useRegistry(MentionTypes)?.get(type)?.value;
	// Its type may be gone or another one since it was typed.
	if (entry === undefined || checkValue(entry.type.subject, subject) !== undefined) return `@${label}`;
	const { chip: Own, icon: Icon } = entry.page;
	if (Own !== undefined)
		return <Own label={label} place="composer" subject={subject} where={where} WithTooltip={Titled} />;
	return (
		<Pill.Root data-chip-kind="mention" density="compact" variant="soft">
			<Pill.Icon>
				<Icon />
			</Pill.Icon>
			<Pill.Label>{label}</Pill.Label>
		</Pill.Root>
	);
}

const Titled = ({ render, tooltip, children }: ChipTooltipProps) =>
	cloneElement(render as ReactElement<{ title?: string }>, { title: tooltip }, children);

function OnItsWay({ id, label }: { readonly id: string; readonly label: string }) {
	const { t } = useMessages(messages);
	const upload = useFiles(use(FieldPlace)!.ask).upload(id);
	const failed = upload?.failed !== undefined;
	return (
		<Pill.Root
			data-ask-upload={failed ? "failed" : "uploading"}
			data-chip-kind="upload"
			density="compact"
			semantic={failed ? "negative" : undefined}
			title={label}
			variant="soft"
		>
			<Pill.Icon>
				<UploadFileIcon />
			</Pill.Icon>
			<Pill.Label>{label}</Pill.Label>
			{failed ? null : (
				<Pill.Progress aria-label={t("uploadingFile", label)} value={Math.round(100 * (upload?.sent ?? 0))} />
			)}
		</Pill.Root>
	);
}
