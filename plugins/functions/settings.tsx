// The functions' settings: their model, what each one sends, with its switch, and the project's own.
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type MakeProps,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type ReactNode, useEffect, useState } from "react";
import { Alert } from "../shared/icons.tsx";
import { FunctionsKind, NO_SETTINGS, type Own, type Settings } from "./contract.ts";
import { messages } from "./messages.ts";

type Props = ThingSettingsProps<typeof FunctionsKind, ["settings", "pauses"]>;

export function FunctionsSettings({ held, thing, workspace, readOnly }: Props) {
	const { t, locale } = useMessages(messages);
	const edit = readOnly ? undefined : held.can.edit;
	const { overlap, error } = useAction(edit);
	const listed = useThings(workspace, { kind: FunctionsKind });
	// The whole Pi's is the one its plugin made, and fixed.
	const own = listed.kind === "ready" && listed.rows.find((each) => each.thing === thing)?.fixed === false;
	const { settings, pauses } = held.data;
	const paused = (kind: "text" | "classify") => {
		const found = pauses.find((each) => each.kind === kind && each.until > Date.now());
		if (found === undefined) return null;
		const time = new Date(found.until).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
		return <RowNote Icon={Alert}>{t("paused", time, found.why)}</RowNote>;
	};
	return (
		<Rows
			error={error}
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
		</Rows>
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
	return start === undefined ? null : <MakeForm {...props} start={start} />;
}

function MakeForm({ workspace, blocked, onState, start }: MakeFunctions & { readonly start: Settings }) {
	const [settings, setSettings] = useState(start);
	useMakeState(onState, () => ({ kind: "ready", input: { settings } }), [settings]);
	return (
		<Rows
			onModel={blocked ? undefined : (model) => setSettings({ ...settings, model })}
			onSwitch={blocked ? undefined : (name, on) => setSettings({ ...settings, off: switched(settings, name, on) })}
			own
			settings={settings}
			workspace={workspace}
		/>
	);
}

const switched = ({ off }: Settings, name: string, on: boolean) => [
	...off.filter((each) => each !== name),
	...(on ? [] : [name]),
];

type OnSwitch = ((name: string, on: boolean) => void) | undefined;

function Rows({
	settings,
	own,
	workspace,
	onModel,
	onSwitch,
	paused,
	error,
	children,
}: {
	readonly settings: Settings;
	readonly own: boolean;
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
	return (
		<>
			<RowNote>{t("note")}</RowNote>
			{own ? <RowNote>{t("ownNote")}</RowNote> : null}
			<RowHeading>{t("model")}</RowHeading>
			<RowNote>{t("company")}</RowNote>
			<RowList>
				<ModelPicker
					models={offered.kind === "ready" ? offered.rows : undefined}
					value={settings.model}
					variant="rows"
					{...(onModel && { onChange: onModel, onNone: () => onModel(null) })}
				/>
			</RowList>
			{paused}
			<RowHeading>{t("sends")}</RowHeading>
			<RowList>
				{(["explain", "name"] as const).map((name) => (
					<Switch
						description={t(`${name}Sends`)}
						key={name}
						label={t(name)}
						name={name}
						onSwitch={onSwitch}
						settings={settings}
					/>
				))}
			</RowList>
			{children}
			<ErrorLine text={error ?? failed} />
		</>
	);
}

function Switch(props: {
	readonly name: string;
	readonly label: string;
	readonly description: string;
	readonly settings: Settings;
	readonly onSwitch: OnSwitch;
}) {
	const { name, onSwitch } = props;
	return (
		<SwitchRow
			checked={!props.settings.off.includes(name)}
			data={{ "data-function": name }}
			description={props.description}
			label={props.label}
			{...(onSwitch && { onChange: (on: boolean) => onSwitch(name, on) })}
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
					<RowHeading>{t("own")}</RowHeading>
					<RowNote>{t(words[own.state])}</RowNote>
					{own.functions.map((each) =>
						each.fault === null ? null : (
							<RowNote data={{ "data-function-fault": each.name }} Icon={Alert} key={each.name}>
								{`${each.name}.md: ${locale?.startsWith("de") ? each.fault.de : each.fault.en}`}
							</RowNote>
						),
					)}
					{used.map(({ name, adds, description }) =>
						adds ? (
							<RowNote key={name}>
								{t("adds", t(name as "explain" | "name"))} {description}
							</RowNote>
						) : null,
					)}
					<RowList>
						{used.map(({ name, adds, description }) =>
							adds ? null : (
								<Switch
									description={description}
									key={name}
									label={name}
									name={name}
									onSwitch={onSwitch}
									settings={settings}
								/>
							),
						)}
					</RowList>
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
