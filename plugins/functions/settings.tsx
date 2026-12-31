// The functions' settings: their model, what each one sends, with its switch, and the project's own.
import { Switch as Toggle } from "@earendil-works/elanor-react";
import { idOf, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AutoAwesomeIcon,
	ErrorLine,
	type MakeProps,
	PickRow,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { Alert, Flag } from "../shared/icons.tsx";
import { Intro, Line, Page, Row, type SetAt, Strip, Table } from "../shared/settings-look.tsx";
import { type Fired, FunctionsKind, NO_SETTINGS, type Own, type Settings, switched } from "./contract.ts";
import { messages } from "./messages.ts";
import { type ShippedName, SWITCHED } from "./shipped.ts";

type Props = ThingSettingsProps<typeof FunctionsKind, ["settings", "pauses", "fired"]>;

export function FunctionsSettings({ held, thing, workspace, readOnly }: Props) {
	const { t, locale } = useMessages(messages);
	const edit = readOnly ? undefined : held.can.edit;
	const { overlap, error } = useAction(edit);
	const listed = useThings(workspace, { kind: FunctionsKind });
	// The whole Pi's is the one its plugin made, and fixed.
	const row = listed.kind === "ready" ? listed.rows.find((each) => each.thing === thing) : undefined;
	const own = row?.fixed === false;
	// What a project's own is compared with: the whole Pi's, which it overrides. A guest who can't read that sees none.
	const pi = listed.kind === "ready" ? listed.rows.find((each) => each.fixed) : undefined;
	const above = useThing(FunctionsKind, workspace, own && pi ? idOf(FunctionsKind, pi) : undefined, SETTINGS);
	const { settings, pauses } = held.data;
	const paused = (kind: "text" | "classify") => {
		const found = pauses.find((each) => each.kind === kind && each.until > Date.now());
		if (found === undefined) return null;
		const time = new Date(found.until).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
		return <RowNote Icon={Alert}>{t("paused", time, found.why)}</RowNote>;
	};
	return (
		<Rows
			above={above.kind === "ready" ? above.held.data.settings : undefined}
			error={error}
			from={row !== undefined && row.from !== null}
			onModel={edit && ((model) => void overlap((ctx) => edit.setModel({ model }, ctx)))}
			onSwitch={edit && ((name, on) => void overlap((ctx) => edit.setOn({ name, on }, ctx)))}
			own={own}
			paused={paused("text")}
			settings={settings}
			workspace={workspace}
		>
			<OwnFunctions
				held={held}
				onSwitch={edit && ((name, on) => void overlap((ctx) => edit.setOn({ name, on }, ctx)))}
				paused={paused("classify")}
				settings={settings}
			/>
			<Rules fired={held.data.fired} />
		</Rows>
	);
}

/** Each rule that fired at the sessions below, with how often and its newest lines; nothing before one did. */
function Rules({ fired }: { readonly fired: Fired }) {
	const { t, locale } = useMessages(messages);
	const names = Object.keys(fired).sort();
	if (names.length === 0) return null;
	const time = (at: number) =>
		new Date(at).toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
	return (
		<Table hint={t("rulesHint")} title={t("rules")}>
			{names.map((name) => {
				const { count, lines } = fired[name]!;
				return (
					<Fragment key={name}>
						<Row data={{ "data-rule": name }} name={name} Sign={Flag} value={t("firedTimes", count)} />
						{lines.toReversed().map(({ at, line }) => (
							<Line key={at}>{`${time(at)} · ${line}`}</Line>
						))}
					</Fragment>
				);
			})}
		</Table>
	);
}

const SETTINGS = ["settings"] as const;

type MakeFunctions = MakeProps<{ settings: Settings }>;

/** A project's own: it starts from what holds there, so that only what is changed differs. */
export function FunctionsMake({ overrides, ...props }: MakeFunctions) {
	return overrides === undefined ? (
		<MakeForm {...props} start={NO_SETTINGS} />
	) : (
		<FromThing {...props} thing={overrides} />
	);
}

function FromThing({ thing, ...props }: MakeFunctions & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		FunctionsKind,
		props.workspace,
		thing,
		SETTINGS,
		({ settings }) => settings,
		NO_SETTINGS,
	);
	return start === undefined ? null : <MakeForm {...props} above={start} start={start} />;
}

function MakeForm({
	workspace,
	blocked,
	onState,
	start,
	above,
}: MakeFunctions & { readonly start: Settings; readonly above?: Settings }) {
	const [settings, setSettings] = useState(start);
	useMakeState(onState, () => ({ kind: "ready", input: { settings } }), [settings]);
	return (
		<Rows
			above={above}
			onModel={blocked ? undefined : (model) => setSettings({ ...settings, model })}
			onSwitch={blocked ? undefined : (name, on) => setSettings(switched(settings, { [name]: on }))}
			own
			settings={settings}
			workspace={workspace}
		/>
	);
}

type OnSwitch = ((name: string, on: boolean) => void) | undefined;

const same = (a: Settings["model"], b: Settings["model"]) =>
	a === b ||
	(a !== null && b !== null && a.provider === b.provider && a.model === b.model && a.thinking === b.thinking);

/**
 * The model, then a switch for each function. `own`: a project's; `above`: the whole Pi's, which a project's own is
 * compared with; `from`: shown below where it lives, where Pi Roam's own line says whose it is.
 */
function Rows({
	settings,
	above,
	own,
	from = false,
	workspace,
	onModel,
	onSwitch,
	paused,
	error,
	children,
}: {
	readonly settings: Settings;
	readonly above?: Settings | undefined;
	readonly own: boolean;
	readonly from?: boolean;
	readonly workspace: WorkspaceId;
	/** None: read only. */
	readonly onModel: ((model: Settings["model"]) => void) | undefined;
	readonly onSwitch: OnSwitch;
	readonly paused?: ReactNode;
	readonly error?: string | undefined;
	readonly children?: ReactNode;
}) {
	const { t } = useMessages(messages);
	const offered = useSessionModels(workspace, "new");
	const failed = offered.kind === "failed" ? offered.error : offered.kind === "unavailable" ? offered.why : undefined;
	const on = (name: string) => !settings.off.includes(name);
	const changed =
		above === undefined
			? undefined
			: Number(!same(settings.model, above.model)) +
				SWITCHED.filter((name) => on(name) !== !above.off.includes(name)).length;
	const set: { at: SetAt; text: string } =
		settings.model === null
			? { at: "none", text: t("setNone") }
			: !own
				? { at: "pi", text: t("setPi") }
				: above === undefined
					? { at: "pi", text: t("setOwn") }
					: same(settings.model, above.model)
						? { at: "pi", text: t("setSame") }
						: { at: "changed", text: t("setChanged") };
	return (
		<Page>
			{!own && from ? null : (
				<Strip
					count={changed === undefined ? undefined : t("changedOf", changed, SWITCHED.length + 1)}
					line={t(own ? "ownStripLine" : "piStripLine")}
					own={own}
					title={t(own ? "ownStrip" : "piStrip")}
				/>
			)}
			<Intro
				label={t("howItApplies")}
				line={t("note")}
				notes={[
					...(own ? [t("ownNote")] : []),
					t("company"),
					...SWITCHED.map((name) => (
						<>
							<b>{t(name)}:</b> {t(`${name}Sends`)}
						</>
					)),
				]}
			/>
			<Table hint={t("modelHint")} title={t("model")}>
				<Row
					data={{ "data-function-model": "" }}
					line={t("modelLine")}
					name={t("modelName")}
					set={set}
					Sign={AutoAwesomeIcon}
					value={
						<ModelPicker
							models={offered.kind === "ready" ? offered.rows : undefined}
							value={settings.model}
							variant="ghost"
							{...(onModel && { onChange: onModel, onNone: () => onModel(null) })}
						/>
					}
				/>
			</Table>
			{paused}
			<Table hint={t("onOf", SWITCHED.filter(on).length, SWITCHED.length)} title={t("sends")}>
				{SWITCHED.map((name) => (
					<Switch
						changed={above !== undefined && on(name) === above.off.includes(name) ? t("setChanged") : undefined}
						key={name}
						label={t(name)}
						line={t(`${name}Short`)}
						name={name}
						onSwitch={onSwitch}
						settings={settings}
					/>
				))}
			</Table>
			{children}
			<ErrorLine text={error ?? failed} />
		</Page>
	);
}

/** A function's row, with its switch at the end. */
function Switch(props: {
	/** How a project's own differs here from the whole Pi's, in words. */
	readonly changed?: string | undefined;
	readonly name: string;
	readonly label: string;
	readonly line: string;
	readonly settings: Settings;
	readonly onSwitch: OnSwitch;
}) {
	const { name, label, onSwitch } = props;
	return (
		<Row
			data={{ "data-function": name }}
			end={
				<Toggle.Root
					aria-label={label}
					checked={!props.settings.off.includes(name)}
					disabled={onSwitch === undefined}
					onCheckedChange={(on) => onSwitch?.(name, on)}
				>
					<Toggle.Thumb />
				</Toggle.Root>
			}
			line={props.line}
			name={label}
			{...(props.changed && { set: { at: "changed", text: props.changed } })}
			Sign={AutoAwesomeIcon}
		/>
	);
}

/** What the project's files say, as they are when the page opens; nothing for the whole Pi. */
function OwnFunctions({
	held,
	settings,
	onSwitch,
	paused,
}: Pick<Props, "held"> & {
	readonly settings: Settings;
	readonly onSwitch: OnSwitch;
	readonly paused: ReactNode;
}) {
	const { t, locale } = useMessages(messages);
	const { read } = held.can;
	const { overlap, error } = useAction(read);
	const [own, setOwn] = useState<Own>();
	useEffect(() => {
		if (read === undefined) return;
		let shown = true;
		void overlap((ctx) => read.own({}, ctx)).then((answer) => {
			if (shown && answer.kind === "done") setOwn(answer.value);
		});
		return () => {
			shown = false;
		};
	}, [read, overlap]);
	if (error !== undefined) return <ErrorLine text={error} />;
	const classifies = own?.functions.some(({ kind }) => kind === "classify") === true;
	const words = {
		none: "ownNoRepository",
		failed: "ownFailed",
		read: own?.functions.length === 0 ? "ownNone" : "ownLine",
	} as const;
	const used = own?.functions.filter(({ fault }) => fault === null) ?? [];
	return (
		<>
			{classifies || settings.classifier !== null ? (
				<Classifier edit={onSwitch && held.can.edit} paused={paused} read={read} settings={settings} />
			) : null}
			{own === undefined || own.state === "elsewhere" ? null : (
				<>
					<Table title={t("own")}>
						{used.map(({ name, adds, description }) =>
							adds ? null : (
								<Switch
									key={name}
									label={name}
									line={description}
									name={name}
									onSwitch={onSwitch}
									settings={settings}
								/>
							),
						)}
						<Line>{t(words[own.state])}</Line>
						{own.functions.map((each) =>
							each.fault === null ? null : (
								<Line data={{ "data-function-fault": each.name }} Icon={Alert} key={each.name}>
									{`${each.name}.md: ${locale?.startsWith("de") ? each.fault.de : each.fault.en}`}
								</Line>
							),
						)}
						{used.map(({ name, adds, description }) =>
							adds ? (
								<Line key={name}>
									{t("adds", t(name as ShippedName))} {description}
								</Line>
							) : null,
						)}
					</Table>
					{own.more === 0 ? null : <RowNote>{t("more", own.more)}</RowNote>}
				</>
			)}
		</>
	);
}

/** Pi Roam's own picker knows chat models alone. */
function Classifier({
	read,
	edit,
	settings: { classifier },
	paused,
}: {
	readonly read: Props["held"]["can"]["read"];
	readonly edit: Props["held"]["can"]["edit"];
	readonly settings: Settings;
	readonly paused: ReactNode;
}) {
	const { t } = useMessages(messages);
	const { overlap, error } = useAction(read);
	type Choice = { readonly value: string; readonly label: string; readonly choice: Settings["classifier"] };
	const [offered, setOffered] = useState<readonly Choice[]>();
	useEffect(() => {
		if (read === undefined) return;
		let shown = true;
		void overlap((ctx) => read.classifiers({}, ctx)).then((answer) => {
			if (!shown || answer.kind !== "done") return;
			setOffered(
				answer.value.flatMap(({ provider, name, models }) =>
					models.map(({ model, name: called }) => ({
						value: `${provider} ${model}`,
						label: `${called} · ${name}`,
						choice: { provider, model },
					})),
				),
			);
		});
		return () => {
			shown = false;
		};
	}, [read, overlap]);
	const options = [{ value: "", label: t("none"), choice: null }, ...(offered ?? [])];
	const missing = classifier && (offered === undefined ? classifier.model : t("gone", classifier.model));
	return (
		<>
			<RowNote>{t("classifierLine")}</RowNote>
			<RowList>
				<PickRow
					label={t("classifier")}
					options={options}
					placeholder={missing ?? t("none")}
					value={classifier === null ? "" : `${classifier.provider} ${classifier.model}`}
					{...(edit && {
						onPick: (value: string) => {
							const picked = options.find((each) => each.value === value);
							if (picked !== undefined)
								void overlap((ctx) => edit.setClassifier({ classifier: picked.choice }, ctx));
						},
					})}
				/>
			</RowList>
			{paused}
			<ErrorLine text={error} />
		</>
	);
}
