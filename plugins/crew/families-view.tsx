// The model families on the page: where they are set, and what an agent starts on in words.
import { idOf, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	ErrorLine,
	inEffectOf,
	type MakeProps,
	type ThingSettingsProps,
	useAction,
	useLinks,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type ComponentType, useState } from "react";
import { Bolt, Branch, Return } from "../shared/icons.tsx";
import { UltimateMark } from "../shared/mark.tsx";
import { Intro, Line, Page, Row, type SetAt, Step, Strip, Table } from "../shared/settings-look.tsx";
import {
	FAMILY_NAMES,
	type Families,
	FamiliesKind,
	helpersIn,
	NO_FAMILIES,
	NO_SPEEDS,
	ROW_NAMES,
	type RowName,
	SPEEDS_OF,
	SPEEDS_PROVIDER,
	type Speed,
	type Speeds,
	speedOf,
} from "./families.ts";
import { messages } from "./messages.ts";
import { ROLE_SIGNS } from "./signs.tsx";

const READ = ["families", "speeds"] as const;

/** A row as people read it: names, the same in every language. */
const titleOf = (row: RowName) =>
	row === "ultimate"
		? "Ultimate"
		: row === "coordinator"
			? "Coordinators"
			: row === "coordinatorFallback"
				? "Fallback"
				: `${row[0]!.toUpperCase()}${row.slice(1)}`;

export function FamiliesSettings({
	held,
	thing,
	workspace,
	readOnly,
}: ThingSettingsProps<typeof FamiliesKind, ["families", "speeds"]>) {
	const edit = readOnly ? undefined : held.can.edit;
	const { overlap, error } = useAction(edit);
	const listed = useThings(workspace, { kind: FamiliesKind });
	// The whole Pi's is the one its plugin made, and fixed.
	const row = listed.kind === "ready" ? listed.rows.find((each) => each.thing === thing) : undefined;
	// What a project's own is compared with: the whole Pi's, which it overrides. A guest who can't read that sees none.
	const pi = listed.kind === "ready" ? listed.rows.find((each) => each.fixed) : undefined;
	const own = row && !row.fixed;
	const above = useThing(FamiliesKind, workspace, own && pi ? idOf(FamiliesKind, pi) : undefined, READ);
	return (
		<Rows
			above={above.kind === "ready" ? above.held.data.families : undefined}
			error={error}
			aboveSpeeds={above.kind === "ready" ? above.held.data.speeds : undefined}
			families={held.data.families}
			from={row !== undefined && row.from !== null}
			onSet={edit && ((family, model) => void overlap((ctx) => edit.setFamily({ family, model }, ctx)))}
			onSpeed={edit && ((family, speed) => void overlap((ctx) => edit.setSpeed({ family, speed }, ctx)))}
			own={own}
			speeds={held.data.speeds}
			workspace={workspace}
		/>
	);
}

type MakeFamilies = MakeProps<{ families: Families; speeds: Speeds }>;
type Both = { readonly families: Families; readonly speeds: Speeds };
const NOTHING: Both = { families: NO_FAMILIES, speeds: NO_SPEEDS };

/** A project's own: it starts from those that hold there, so that only what is changed differs. */
export function FamiliesMake({ overrides, ...props }: MakeFamilies) {
	return overrides === undefined ? (
		<MakeForm {...props} start={NOTHING} />
	) : (
		<FromThing {...props} thing={overrides} />
	);
}

function FromThing({ thing, ...props }: MakeFamilies & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		FamiliesKind,
		props.workspace,
		thing,
		READ,
		({ families, speeds }): Both => ({ families, speeds }),
		NOTHING,
	);
	return start === undefined ? null : <MakeForm {...props} above={start} start={start} />;
}

function MakeForm({
	workspace,
	blocked,
	onState,
	start,
	above,
}: MakeFamilies & { readonly start: Both; readonly above?: Both }) {
	const [families, setFamilies] = useState(start.families);
	const [speeds, setSpeeds] = useState(start.speeds);
	useMakeState(onState, () => ({ kind: "ready", input: { families, speeds } }), [families, speeds]);
	return (
		<Rows
			above={above?.families}
			aboveSpeeds={above?.speeds}
			families={families}
			onSet={blocked ? undefined : (family, model) => setFamilies((now) => ({ ...now, [family]: model }))}
			onSpeed={blocked ? undefined : (family, speed) => setSpeeds((now) => ({ ...now, [family]: speed }))}
			own
			speeds={speeds}
			workspace={workspace}
		/>
	);
}

/** Those people talk to, and the fallback of one of them. */
const TALK = ["ultimate", "coordinator", "coordinatorFallback"] as const;

const SIGNS: Readonly<Record<RowName, ComponentType>> = {
	ultimate: UltimateMark,
	coordinator: Branch,
	coordinatorFallback: Return,
	review: ROLE_SIGNS.reviewer,
	fast: ROLE_SIGNS.worker,
	tiny: ROLE_SIGNS.scout,
	design: ROLE_SIGNS.designer,
};

const same = (a: ModelChoice | null, b: ModelChoice | null) =>
	a === b ||
	(a !== null && b !== null && a.provider === b.provider && a.model === b.model && a.thinking === b.thinking);

/**
 * Ultimate, the coordinators and the four families, a table each of those you talk to and of the helpers. `own`: a
 * project's, not the whole Pi's, `undefined` while that isn't known; `above`: the whole Pi's, which a project's own is
 * compared with; `from`: shown below where it lives, where Pi Roam's own line says whose it is.
 */
function Rows({
	families,
	speeds,
	above,
	aboveSpeeds,
	own,
	from = false,
	workspace,
	onSet,
	onSpeed,
	error,
}: {
	readonly families: Families;
	readonly speeds: Speeds;
	readonly above?: Families | undefined;
	readonly aboveSpeeds?: Speeds | undefined;
	readonly own: boolean | undefined;
	readonly from?: boolean;
	readonly workspace: WorkspaceId;
	/** None: read only. */
	readonly onSet: ((row: RowName, model: Families[RowName]) => void) | undefined;
	readonly onSpeed?: ((row: RowName, speed: Speeds[RowName]) => void) | undefined;
	readonly error?: string | undefined;
}) {
	const { t } = useMessages(messages);
	const offered = useSessionModels(workspace, "new");
	const failed = offered.kind === "failed" ? offered.error : offered.kind === "unavailable" ? offered.why : undefined;
	/** Whether `row`'s speed is the whole Pi's: an older one has none, all standard. */
	const sameSpeed = (row: RowName) => speeds[row] === (aboveSpeeds?.[row] ?? null);
	const changed = ROW_NAMES.filter(
		(name) => above !== undefined && (!same(families[name], above[name]) || !sameSpeed(name)),
	).length;
	const speedWord = (speed: Speed | null) =>
		t(speed === null ? "speedStandard" : speed === "fast" ? "speedFast" : "speedUltrafast");
	/** The speeds `row`'s model offers through OpenAI Codex; none for another model or provider. */
	const speedsOf = (row: RowName): readonly Speed[] => {
		const choice = families[row];
		if (choice === null || offered.kind !== "ready") return [];
		const provider = offered.rows.find(({ provider }) => provider === choice.provider);
		if (provider?.providerName !== SPEEDS_PROVIDER || !Object.hasOwn(SPEEDS_OF, choice.model)) return [];
		return (["fast", "ultrafast"] as const).filter((speed) => speedOf(choice.model, speed) !== undefined);
	};
	/** A row's speed where it counts: its model offers it. */
	const speedAt = (row: RowName): Speed | null => {
		const speed = speeds[row];
		return speed !== null && speedsOf(row).includes(speed) ? speed : null;
	};
	/** Under a table's rows, those of them that run faster, and what that costs. */
	const fasterOf = (names: readonly RowName[]) => {
		const faster = names.filter((name) => speedAt(name) !== null);
		if (faster.length === 0) return null;
		const each = faster.map((name) => {
			const speed = speedAt(name)!;
			return t("speedRow", titleOf(name), speedWord(speed), speedOf(families[name]!.model, speed)!);
		});
		return (
			<Line data={{ "data-crew-speeds": "" }} Icon={Bolt}>
				{t("speedsOn", each.join(", "))}
			</Line>
		);
	};
	const set = (name: RowName): { at: SetAt; text: string } =>
		families[name] === null
			? { at: "none", text: t("setNone") }
			: !own
				? { at: "pi", text: t("setPi") }
				: above === undefined
					? { at: "pi", text: t("setOwn") }
					: same(families[name], above[name]) && sameSpeed(name)
						? { at: "pi", text: t("setSame") }
						: { at: "changed", text: t("setChanged") };
	const columns = {
		who: t("colWho"),
		value: [t("colModel"), t("colThinking")],
		aside: t("colSpeed"),
		set: t("colSet"),
	};
	const speedKey = (name: RowName) => {
		const offers = speedsOf(name);
		if (offers.length === 0) return null;
		const model = families[name]!.model;
		const choices: readonly (Speed | "standard")[] = ["standard", ...offers];
		const now = speedAt(name) ?? "standard";
		const told = (speed: Speed | "standard") =>
			speed === "standard" ? speedWord(null) : t("speedUses", speedWord(speed), speedOf(model, speed)!);
		return (
			<Step
				choices={choices}
				data={{ "data-crew-speed": name }}
				label={(speed) => speedWord(speed === "standard" ? null : speed)}
				onChange={onSpeed && ((next) => onSpeed(name, next === "standard" ? null : next))}
				title={(speed, next) => t("speedKey", told(speed), speedWord(next === "standard" ? null : next))}
				value={now}
			/>
		);
	};
	const rows = (names: readonly RowName[]) =>
		names.map((name) => (
			<Row
				data={{ "data-crew-family": name }}
				key={name}
				line={
					name === "ultimate"
						? "@ultimate"
						: name === "coordinator"
							? t("coordinatorLine")
							: name === "coordinatorFallback"
								? t("fallbackLine")
								: helpersIn(name).join(", ")
				}
				name={titleOf(name)}
				set={set(name)}
				Sign={SIGNS[name]}
				aside={speedKey(name)}
				value={
					<ModelPicker
						models={offered.kind === "ready" ? offered.rows : undefined}
						value={families[name]}
						variant="ghost"
						{...(onSet && {
							onChange: (model: ModelChoice) => onSet(name, model),
							onNone: () => onSet(name, null),
						})}
					/>
				}
				whole={name === "ultimate"}
			/>
		));
	return (
		<Page>
			{own === undefined || (!own && from) ? null : (
				<Strip
					count={own && above !== undefined ? t("changedOf", changed, ROW_NAMES.length) : undefined}
					line={t(own ? "familiesOwnLine" : "familiesPiLine")}
					own={own}
					title={t(own ? "familiesOwnTitle" : "familiesPiTitle")}
				/>
			)}
			<Intro
				label={t("howItApplies")}
				line={t("familiesIntro")}
				notes={[
					...(own ? [t("familiesOwnNote")] : []),
					t("familiesWhen"),
					t("familiesNone"),
					t("familiesFallback"),
					t("familiesChat"),
					t("familiesSpeed"),
					t("familiesSee"),
				]}
			/>
			<Table columns={columns} hint={t("talkCount")} title={t("talk")}>
				{rows(TALK)}
				{fasterOf(TALK)}
			</Table>
			<Table columns={columns} hint={t("familiesCount", FAMILY_NAMES.length)} title={t("helpers")}>
				{rows(FAMILY_NAMES)}
				{fasterOf(FAMILY_NAMES)}
			</Table>
			<ErrorLine text={error ?? failed} />
		</Page>
	);
}

/**
 * What an agent of a row (`null`: of none) starts on at `workspace`, in words; where that is set, and whether for the
 * project alone.
 */
export function useFamilyModels(workspace: WorkspaceId) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const listed = useThings(workspace, { kind: FamiliesKind });
	const rows = listed.kind === "ready" ? listed.rows : [];
	const inEffect = inEffectOf(rows, FamiliesKind.name);
	// Disabled here, it is still the way to its settings.
	const row = inEffect ?? rows.at(-1);
	const thing = row && idOf(FamiliesKind, row);
	const hold = useThing(FamiliesKind, workspace, thing, READ);
	const offered = useSessionModels(workspace, "new");
	/** `none`: what it starts on when nothing is set for it. */
	const startsOn = (family: RowName | null | undefined, none = t("starters")): string | undefined => {
		if (family === undefined || listed.kind !== "ready") return undefined;
		if (family === null || inEffect === undefined) return none;
		if (hold.kind !== "ready") return undefined;
		const choice = hold.held.data.families[family];
		return choice === null ? none : chosen(choice);
	};
	/** A model picked, in words. */
	const chosen = (choice: ModelChoice): string => {
		if (offered.kind !== "ready") return choice.model;
		const known = offered.rows
			.find(({ provider }) => provider === choice.provider)
			?.models.find(({ model }) => model === choice.model);
		return known === undefined
			? t("modelGone", choice.model)
			: known.reasoning
				? `${known.name} · ${choice.thinking}`
				: known.name;
	};
	/** Ultimate's is what was set, not what its session runs on: somebody may have picked another one there. */
	const words = (row: RowName | null | undefined) => {
		if (row !== "ultimate") return startsOn(row);
		const set = hold.kind === "ready" && inEffect !== undefined && hold.held.data.families.ultimate !== null;
		return set ? t("modelSet", startsOn(row)!) : undefined;
	};
	// From here, not where it lives: a project's guest can't open that.
	const href = thing && links.href({ kind: "thing", workspace, thing }, { kind: "settings" });
	return { words, startsOn, chosen, href, own: inEffect?.fixed === false };
}
