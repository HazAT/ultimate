// The model families on the page: where they are set, and what an agent starts on in words.
import { idOf, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	ErrorLine,
	inEffectOf,
	type MakeProps,
	RowHeading,
	RowList,
	RowNote,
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
import { Fragment, useState } from "react";
import {
	FAMILY_NAMES,
	type Families,
	FamiliesKind,
	type FamilyName,
	helpersIn,
	NO_FAMILIES,
	ROW_NAMES,
	type RowName,
} from "./families.ts";
import { messages } from "./messages.ts";

const READ = ["families"] as const;

/** A row as people read it: names, the same in every language. */
const titleOf = (row: RowName) =>
	row === "ultimate" ? "Ultimate" : row === "coordinator" ? "Coordinators" : ofFamily(row);
const ofFamily = (family: FamilyName) =>
	`${family[0]!.toUpperCase()}${family.slice(1)} · ${helpersIn(family).join(", ")}`;

export function FamiliesSettings({
	held,
	thing,
	workspace,
	readOnly,
}: ThingSettingsProps<typeof FamiliesKind, ["families"]>) {
	const edit = readOnly ? undefined : held.can.edit;
	const { overlap, error } = useAction(edit);
	const listed = useThings(workspace, { kind: FamiliesKind });
	// The whole Pi's is the one its plugin made, and fixed.
	const row = listed.kind === "ready" ? listed.rows.find((each) => each.thing === thing) : undefined;
	return (
		<Rows
			error={error}
			families={held.data.families}
			onSet={edit && ((family, model) => void overlap((ctx) => edit.setFamily({ family, model }, ctx)))}
			own={row && !row.fixed}
			workspace={workspace}
		/>
	);
}

type MakeFamilies = MakeProps<{ families: Families }>;

/** A project's own: it starts from those that hold there, so that only what is changed differs. */
export function FamiliesMake({ overrides, ...props }: MakeFamilies) {
	return overrides === undefined ? (
		<MakeForm {...props} start={NO_FAMILIES} />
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
		({ families }) => families,
		NO_FAMILIES,
	);
	return start === undefined ? null : <MakeForm {...props} start={start} />;
}

function MakeForm({ workspace, blocked, onState, start }: MakeFamilies & { readonly start: Families }) {
	const [families, setFamilies] = useState(start);
	useMakeState(onState, () => ({ kind: "ready", input: { families } }), [families]);
	return (
		<Rows
			families={families}
			onSet={blocked ? undefined : (family, model) => setFamilies((now) => ({ ...now, [family]: model }))}
			own
			workspace={workspace}
		/>
	);
}

/** Ultimate, the coordinators and the four families; `own`: a project's, not the whole Pi's, `undefined` while that isn't known. */
function Rows({
	families,
	own,
	workspace,
	onSet,
	error,
}: {
	readonly families: Families;
	readonly own: boolean | undefined;
	readonly workspace: WorkspaceId;
	/** None: read only. */
	readonly onSet: ((row: RowName, model: Families[RowName]) => void) | undefined;
	readonly error?: string | undefined;
}) {
	const { t } = useMessages(messages);
	const offered = useSessionModels(workspace, "new");
	const failed = offered.kind === "failed" ? offered.error : offered.kind === "unavailable" ? offered.why : undefined;
	return (
		<>
			{own === undefined ? null : <RowNote>{t(own ? "familiesOwnNote" : "familiesNote")}</RowNote>}
			{ROW_NAMES.map((name) => (
				<Fragment key={name}>
					{name === FAMILY_NAMES[0] ? (
						<section>
							<RowHeading>{t("helpers")}</RowHeading>
							<RowNote>{t("helpersNote")}</RowNote>
							<RowNote>{t("familiesSee")}</RowNote>
						</section>
					) : null}
					<section data-crew-family={name}>
						<RowHeading>{titleOf(name)}</RowHeading>
						{name === "ultimate" ? <RowNote>{t("ultimateNote")}</RowNote> : null}
						{name === "coordinator" ? <RowNote>{t("coordinatorNote")}</RowNote> : null}
						<RowList>
							<ModelPicker
								models={offered.kind === "ready" ? offered.rows : undefined}
								value={families[name]}
								variant="rows"
								{...(onSet && {
									onChange: (model: ModelChoice) => onSet(name, model),
									onNone: () => onSet(name, null),
								})}
							/>
						</RowList>
					</section>
				</Fragment>
			))}
			<ErrorLine text={error ?? failed} />
		</>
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
