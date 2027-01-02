// The repository's settings on Pi Roam's page: one draft for the make form (New here, Override here) and the Settings
// face, saved as a whole since git checks the fields together; and the finished branches kept for their work.
import { Button, Stack, TextArea } from "@earendil-works/elanor-react";
import type { ThingId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CallSplitIcon,
	DeleteIcon,
	ErrorLine,
	InputRow,
	type MakeProps,
	RowHeading,
	RowList,
	RowNote,
	RowSheet,
	SwitchRow,
	TextRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import {
	type Branch,
	type BranchId,
	CHECK_MINUTES,
	NO_BACKGROUND,
	PREFIX,
	type RepositoryInput,
	RepositoryKind,
	type RepositorySettings,
	type SettingChange,
	type SettingName,
} from "./contract.ts";
import { messages } from "./messages.ts";

export const SETTINGS_READ = ["target", "branches"] as const;
const START_READ = ["settings"] as const;

/** Checks as typed: limits as text. */
type Typed = readonly { readonly command: string; readonly minutes: string }[];

/** The settings as typed: numbers and lists as text. */
type Draft = Omit<RepositorySettings, "checks" | "setup" | "files" | "tools" | "background"> & {
	readonly checks: Typed;
	readonly setup: string;
	readonly files: string;
	readonly tools: string;
	readonly background: {
		readonly checks: Typed;
		readonly every: string;
		readonly landings: string;
		readonly quiet: string;
	};
};

const typedOf = (checks: RepositorySettings["checks"]): Typed =>
	checks.map(({ command, minutes }) => ({ command, minutes: String(minutes) }));

const draftOf = ({ checks, setup, files, tools, background, ...settings }: RepositorySettings): Draft => ({
	...settings,
	checks: typedOf(checks),
	setup: setup.join("\n"),
	files: files.join("\n"),
	tools: tools.join("\n"),
	background: {
		checks: typedOf(background.checks),
		every: String(background.every),
		landings: String(background.landings),
		quiet: String(background.quiet),
	},
});

const FIRST: Draft = {
	folder: "",
	target: "main",
	checks: [],
	setup: "",
	isolate: true,
	worktrees: "",
	prefix: PREFIX,
	push: "",
	preview: "",
	after: "",
	files: "",
	tools: "",
	background: { checks: [], every: "0", landings: "0", quiet: String(NO_BACKGROUND.quiet) },
};

/** The fields of `next` that aren't as in `now`. */
const differing = (next: Partial<Draft>, now: Partial<Draft>): Partial<Draft> =>
	Object.fromEntries(
		Object.entries(next).filter(
			([field, value]) => JSON.stringify(value) !== JSON.stringify(now[field as keyof Draft]),
		),
	);

/** The checks typed, without empty ones; `undefined` while a limit is none. */
function checksOf(checks: Typed) {
	const set = checks
		.filter(({ command }) => command.trim() !== "")
		.map(({ command, minutes }) => ({ command, minutes: Number(minutes) }));
	return set.some(({ minutes }) => !isWithin(minutes, 1, 600)) ? undefined : set;
}

const isWithin = (value: number, least: number, most: number) =>
	Number.isInteger(value) && value >= least && value <= most;

/** What the server takes; `undefined` while a number is none. */
function inputOf({ checks, setup, files, tools, background, ...draft }: Draft): RepositoryInput | undefined {
	const set = checksOf(checks);
	const later = checksOf(background.checks);
	const [every, landings, quiet] = [background.every, background.landings, background.quiet].map(Number) as [
		number,
		number,
		number,
	];
	if (set === undefined || later === undefined) return undefined;
	if (!isWithin(every, 0, 168) || !isWithin(landings, 0, 100) || !isWithin(quiet, 1, 600)) return undefined;
	return {
		...draft,
		folder: draft.folder.trim(),
		target: draft.target.trim(),
		worktrees: draft.worktrees.trim(),
		prefix: draft.prefix.trim(),
		push: draft.push.trim(),
		preview: draft.preview.trim(),
		after: draft.after.trim(),
		checks: set,
		setup: setup.split("\n").filter((line) => line.trim() !== ""),
		files: lines(files),
		tools: lines(tools),
		background: { checks: later, every, landings, quiet },
	};
}

/** A list typed one to a line. */
const lines = (text: string) =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "");

/** The make form, starting from the repository it overrides, else in the folder new sessions here start in. */
export function RepositoryMake({ overrides, ...props }: MakeProps<RepositoryInput>) {
	return overrides === undefined ? <FromDefaults {...props} /> : <FromThing {...props} thing={overrides} />;
}

function FromThing({ thing, ...props }: MakeProps<RepositoryInput> & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		RepositoryKind,
		props.workspace,
		thing,
		START_READ,
		({ settings }) => draftOf(settings),
		FIRST,
	);
	return start === undefined ? null : <MakeForm {...props} start={start} />;
}

function FromDefaults(props: MakeProps<RepositoryInput>) {
	const nearest = useNearestDefaults(props.workspace);
	if (nearest.kind === "loading") return null;
	const location = nearest.kind === "ready" ? nearest.defaults?.location : null;
	const folder = location?.kind === "folder" ? location.location.folder : "";
	return <MakeForm {...props} start={{ ...FIRST, folder }} />;
}

function MakeForm({ blocked, onState, start }: MakeProps<RepositoryInput> & { readonly start: Draft }) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState(start);
	useMakeState(onState, () => {
		if (draft.folder.trim() === "") return { kind: "missing", line: t("folderMissing") };
		const input = inputOf(draft);
		return input === undefined ? { kind: "missing", line: t("minutesWrong") } : { kind: "ready", input };
	}, [draft, t]);
	return (
		<div data-branches-make="">
			<RowList>
				<InputRow
					data={{ "data-branches-field": "folder" }}
					description={t("folderLine")}
					label={t("folder")}
					onChange={(folder) => setDraft({ ...draft, folder })}
					value={draft.folder}
				/>
			</RowList>
			<Fields draft={draft} onChange={blocked ? undefined : setDraft} />
		</div>
	);
}

export function RepositorySettingsPart({
	held,
	readOnly,
}: ThingSettingsProps<typeof RepositoryKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { target, branches } = held.data;
	// Given with Configure only; the face then shows the target and the kept branches.
	const settings = useWatch(held.can.edit?.settings);
	const changed = useWatch(held.can.edit?.changed);
	const edit = readOnly ? undefined : held.can.edit;
	const finish = readOnly ? undefined : held.can.finish;
	const saving = useAction(held);
	/** The fields typed here and not saved; all others follow the settings, which @ultimate changes too. */
	const [typed, setTyped] = useState<Partial<Draft>>({});
	const draft = settings === undefined ? undefined : { ...draftOf(settings), ...typed };
	const isTyped = Object.keys(typed).length > 0;
	const input = draft === undefined || !isTyped ? undefined : inputOf(draft);
	const save = async () => {
		if (edit === undefined || input === undefined) return;
		const changes = Object.fromEntries(Object.entries(input).filter(([field]) => field in typed));
		const saved = await saving.run((ctx) => edit.configure(changes, ctx));
		if (saved.kind === "done") setTyped((now) => differing(now, typed));
	};
	return (
		<Stack align="stretch" data-branches-settings="" gap="xxSmall">
			<RowList>
				{held.can.edit === undefined ? <ValueRow label={t("target")} value={target} /> : null}
				{settings === undefined ? null : <ValueRow label={t("folder")} value={settings.folder} />}
			</RowList>
			{draft === undefined ? null : (
				<Fields
					changed={changed}
					draft={draft}
					onChange={edit && ((next) => setTyped((now) => ({ ...now, ...differing(next, draft) })))}
				/>
			)}
			{edit === undefined ? null : (
				<Stack align="end">
					<Button data-branches-save="" disabled={input === undefined} onClick={save} pending={saving.pending}>
						{t("save")}
					</Button>
				</Stack>
			)}
			<ErrorLine text={isTyped && input === undefined ? t("minutesWrong") : saving.error} />
			<Kept
				branches={branches.rows.filter(({ cleanup }) => cleanup.state === "kept")}
				onDiscard={
					finish === undefined
						? undefined
						: ({ branch, cleanup }) => saving.run((ctx) => finish.discard({ branch, work: cleanup.work }, ctx))
				}
			/>
		</Stack>
	);
}

/** Every setting but the folder, with who changed it last; read only without `onChange`. */
function Fields({
	draft,
	changed = [],
	onChange,
}: {
	readonly draft: Draft;
	readonly changed?: readonly SettingChange[] | undefined;
	readonly onChange?: (draft: Draft) => void;
}) {
	const { t } = useMessages(messages);
	/** What stands below setting `name`: `line`, then who changed it. */
	const below = (name: SettingName, line = "") => {
		const last = changed.find(({ setting }) => setting === name);
		if (last === undefined) return line || undefined;
		return (
			<>
				{line}
				{line === "" ? null : <br />}
				{t("changedBy", last.by, last.at)}
			</>
		);
	};
	const text = (
		field: "target" | "worktrees" | "prefix" | "push" | "preview" | "after",
		placeholder?: string,
		description?: string,
	) =>
		onChange === undefined ? (
			<ValueRow description={below(field)} label={t(field)} value={draft[field] || placeholder} />
		) : (
			<InputRow
				data={{ "data-branches-field": field }}
				description={below(field, description)}
				label={t(field)}
				onChange={(value) => onChange({ ...draft, [field]: value })}
				placeholder={placeholder}
				value={draft[field]}
			/>
		);
	return (
		<>
			<RowList>
				<SwitchRow
					checked={draft.isolate}
					data={{ "data-branches-field": "isolate" }}
					description={below("isolate", t("isolateLine"))}
					label={t("isolate")}
					onChange={onChange === undefined ? undefined : (isolate) => onChange({ ...draft, isolate })}
				/>
				{draft.isolate ? (
					<>
						{text("target", undefined, t("targetLine"))}
						{text("worktrees", t("worktreesDefault"))}
						{text("prefix")}
						{text("push", t("pushNone"), t("pushLine"))}
						{text("after", t("afterNone"), t("afterLine"))}
						{text("preview", t("previewNone"), t("previewLine"))}
					</>
				) : null}
			</RowList>
			{draft.isolate ? (
				<>
					<RowHeading>{t("checks")}</RowHeading>
					<RowNote>{below("checks", t("checksLine"))}</RowNote>
					<Checks checks={draft.checks} onChange={onChange && ((checks) => onChange({ ...draft, checks }))} />
					<RowHeading>{t("background")}</RowHeading>
					<RowNote>{below("background", t("backgroundLine"))}</RowNote>
					<Checks
						checks={draft.background.checks}
						data="background"
						onChange={
							onChange && ((checks) => onChange({ ...draft, background: { ...draft.background, checks } }))
						}
					/>
					{draft.background.checks.length === 0 ? null : (
						<RowList>
							{(["every", "landings", "quiet"] as const).map((field) =>
								onChange === undefined ? (
									<ValueRow
										key={field}
										label={t(field)}
										value={t(`${field}Value`, Number(draft.background[field]))}
									/>
								) : (
									<InputRow
										data={{ "data-branches-field": `background-${field}` }}
										description={t(`${field}Line`)}
										key={field}
										label={t(field)}
										onChange={(value) =>
											onChange({ ...draft, background: { ...draft.background, [field]: value } })
										}
										value={draft.background[field]}
									/>
								),
							)}
						</RowList>
					)}
					<RowHeading>{t("setup")}</RowHeading>
					<RowNote>{below("setup", t("setupLine"))}</RowNote>
					<TextArea
						aria-label={t("setup")}
						data-branches-field="setup"
						monospace
						onValueChange={(setup: string) => onChange?.({ ...draft, setup })}
						readOnly={onChange === undefined}
						rows={3}
						spellCheck={false}
						value={draft.setup}
					/>
				</>
			) : null}
			<RowHeading>{t("files")}</RowHeading>
			<RowNote>{below("files", t("filesLine"))}</RowNote>
			<TextArea
				aria-label={t("files")}
				data-branches-field="files"
				monospace
				onValueChange={(files: string) => onChange?.({ ...draft, files })}
				placeholder={t("filesNone")}
				readOnly={onChange === undefined}
				rows={2}
				spellCheck={false}
				value={draft.files}
			/>
			<RowHeading>{t("toolsElsewhere")}</RowHeading>
			<RowNote>{below("tools", t("toolsElsewhereLine"))}</RowNote>
			<TextArea
				aria-label={t("toolsElsewhere")}
				data-branches-field="tools"
				monospace
				onValueChange={(tools: string) => onChange?.({ ...draft, tools })}
				placeholder={t("toolsElsewhereNone")}
				readOnly={onChange === undefined}
				rows={2}
				spellCheck={false}
				value={draft.tools}
			/>
		</>
	);
}

/** A row per check with its limit, and an empty one that adds the next; one emptied goes at the save. */
function Checks({
	checks,
	onChange,
	data = "check",
}: {
	readonly checks: Typed;
	readonly onChange: ((checks: Typed) => void) | undefined;
	/** What its rows are called in tests: `check` or `background`. */
	readonly data?: string;
}) {
	const { t } = useMessages(messages);
	if (onChange === undefined)
		return (
			<RowList>
				{checks.map(({ command, minutes }, at) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a check is its place in the order.
					<ValueRow key={at} label={command} value={`${minutes} min`} />
				))}
			</RowList>
		);
	const rows = [...checks, { command: "", minutes: String(CHECK_MINUTES) }];
	const set = (at: number, change: Partial<Typed[number]>) =>
		onChange(
			rows.map((row, i) => (i === at ? { ...row, ...change } : row)).slice(0, Math.max(checks.length, at + 1)),
		);
	return (
		<RowList>
			{/* biome-ignore-start lint/suspicious/noArrayIndexKey: a check is its place in the order. */}
			{rows.flatMap(({ command, minutes }, at) => [
				<InputRow
					data={{ [`data-branches-${data}`]: String(at) }}
					key={`command-${at}`}
					label={t("check", at + 1)}
					onChange={(value) => set(at, { command: value })}
					placeholder={t("addCheck")}
					value={command}
				/>,
				...(at < checks.length
					? [
							<InputRow
								data={{ [`data-branches-${data}-minutes`]: String(at) }}
								key={`minutes-${at}`}
								label={t("minutes")}
								onChange={(value) => set(at, { minutes: value })}
								value={minutes}
							/>,
						]
					: []),
			])}
			{/* biome-ignore-end lint/suspicious/noArrayIndexKey: a check is its place in the order. */}
		</RowList>
	);
}

/** Each kept branch; pressed, it says why and offers to discard exactly the work named there. */
function Kept({
	branches,
	onDiscard,
}: {
	readonly branches: readonly Branch[];
	readonly onDiscard: ((branch: Branch) => unknown) | undefined;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState<BranchId>();
	const shown = branches.find(({ branch }) => branch === open);
	if (branches.length === 0) return null;
	return (
		<>
			<RowHeading>{t("kept")}</RowHeading>
			<RowNote>{t("keptLine")}</RowNote>
			<RowList>
				{branches.map(({ branch, title, cleanup }) => (
					<ValueRow
						data={{ "data-branches-kept": branch }}
						description={cleanup.reason.split("\n")[0]}
						key={branch}
						label={title}
						onChoose={() => setOpen(branch)}
						value=""
					/>
				))}
			</RowList>
			{shown === undefined ? null : (
				<RowSheet
					Icon={CallSplitIcon}
					line={shown.gitBranch}
					onClose={() => setOpen(undefined)}
					title={shown.title}
				>
					{({ close }) => (
						<RowList>
							<TextRow empty="" text={shown.cleanup.reason} whole />
							{onDiscard === undefined || shown.cleanup.work === "" ? null : (
								<ActionRow
									danger
									data={{ "data-branches-discard": shown.branch }}
									Icon={DeleteIcon}
									label={t("discard")}
									onChoose={() => {
										onDiscard(shown);
										close();
									}}
								/>
							)}
						</RowList>
					)}
				</RowSheet>
			)}
		</>
	);
}
