// How a project's @ultimate stands for this reader, and what they can do about it: the note under a project's message
// box, the head of its own page, and its make form.
import { ArchivedPlace, idOf, Pi, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	AddThing,
	ArchiveIcon,
	ErrorLine,
	type Held,
	type MakeProps,
	NeurologyIcon,
	RowNote,
	useAction,
	useHeld,
	useLocate,
	useMakeState,
	useMe,
	useMessages,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { guarded } from "../shared/guard.tsx";
import { PlaceNote } from "../shared/place-note.tsx";
import { GlobalKind, StandingKind } from "./contract.ts";
import { messages } from "./messages.ts";

export const SESSION = ["session"] as const;
type HeldStanding = Held<typeof StandingKind.contract, typeof SESSION>;

function useOwner(): boolean {
	const me = useMe();
	return me?.kind === "person" && me.owner;
}

/** Under a new session's message box in a project: that it has no @ultimate, or that it is archived or lost its session. */
export const StandingNote = guarded("the note about @ultimate", ({ where }: ComposerButtonProps) =>
	where.session === undefined ? <At place={where.workspace} /> : null,
);

const INFO = ["info"] as const;

function At({ place }: { readonly place: WorkspaceId }) {
	const hold = useWorkspace(place, INFO);
	const info = hold.kind === "ready" ? hold.held.data.info : undefined;
	const isGlobal = info?.present === true && info.kind === Pi.name;
	// The global one has the same shape under another name.
	const Kind = isGlobal ? (GlobalKind as unknown as typeof StandingKind) : StandingKind;
	const list = useThings(place, { kind: Kind });
	const owner = useOwner();
	if (info?.present !== true || list.kind !== "ready") return null;
	// Of the global one only owners hear.
	if (!(isGlobal ? owner : info.kind === Project.name)) return null;
	const row = list.rows.at(-1);
	const thing = row === undefined ? undefined : idOf(Kind, row);
	return thing === undefined ? (
		<Missing Kind={Kind} isGlobal={isGlobal} place={place} />
	) : (
		<Known isGlobal={isGlobal} Kind={Kind} place={place} thing={thing} />
	);
}

type AtPlace = { readonly place: WorkspaceId; readonly Kind: typeof StandingKind };

function Missing({ place, Kind, isGlobal }: AtPlace & { readonly isGlobal: boolean }) {
	const { t } = useMessages(messages);
	const owner = useOwner();
	const [adding, setAdding] = useState(false);
	const close = () => setAdding(false);
	return (
		<>
			<PlaceNote
				act={owner ? { label: t(isGlobal ? "makeGlobal" : "make"), run: () => setAdding(true) } : undefined}
				Icon={NeurologyIcon}
				line={t(isGlobal ? "missingGlobalLine" : owner ? "missingLine" : "missingOwner")}
				name="no-ultimate"
				title={t(isGlobal ? "missingGlobal" : "missing")}
			/>
			{adding ? <AddThing onAdded={close} onClose={close} start={{ kind: Kind.name }} workspace={place} /> : null}
		</>
	);
}

function Known(
	props: AtPlace & {
		readonly thing: NonNullable<ReturnType<typeof idOf<typeof StandingKind>>>;
		readonly isGlobal: boolean;
	},
) {
	const hold = useThing(props.Kind, props.place, props.thing, SESSION);
	return hold.kind === "ready" ? <StandingState held={hold.held} isGlobal={props.isGlobal} quiet /> : null;
}

/**
 * What keeps @ultimate's session from working, and what to do about it: bring it back, or start it. `quiet`: only where
 * something is to be done.
 */
export function StandingState({
	held,
	quiet = false,
	isGlobal = false,
}: {
	readonly held: HeldStanding;
	readonly quiet?: boolean;
	/** Ultimate above all projects, which people know by that name. */
	readonly isGlobal?: boolean;
}) {
	const { session } = held.data;
	return session === null ? (
		<NoSession held={held} isGlobal={isGlobal} />
	) : (
		<Session isGlobal={isGlobal} quiet={quiet} session={session} />
	);
}

function NoSession({ held, isGlobal }: { readonly held: HeldStanding; readonly isGlobal: boolean }) {
	const { t } = useMessages(messages);
	const use = held.can.use;
	const opening = useAction(held);
	const owner = useOwner() && use !== undefined;
	return (
		<PlaceNote
			act={
				owner
					? {
							label: t(isGlobal ? "startGlobal" : "start"),
							pending: opening.pending,
							run: () => void opening.run((ctx) => use.open({}, ctx)),
						}
					: undefined
			}
			error={opening.error}
			Icon={NeurologyIcon}
			line={t(owner ? "noSessionLine" : "noSessionOwner")}
			name="no-session"
			title={t(isGlobal ? "noSessionGlobal" : "noSession")}
		/>
	);
}

const ARCHIVED = ["parent"] as const;

function Session({
	session,
	quiet,
	isGlobal,
}: {
	readonly session: SessionId;
	readonly quiet: boolean;
	readonly isGlobal: boolean;
}) {
	const { t } = useMessages(messages);
	const located = useLocate({ kind: "workspace", workspace: session });
	const archived = useHeld(
		ArchivedPlace,
		located.kind === "unavailable" ? { workspace: session } : undefined,
		ARCHIVED,
	);
	if (located.kind === "ready") return null;
	if (archived.kind === "ready")
		return <Archived isGlobal={isGlobal} parent={archived.held.data.parent} session={session} />;
	if (quiet) return null;
	const failed = [located, archived].find((each) => each.kind === "failed");
	if (failed?.kind === "failed") return <ErrorLine text={failed.error} />;
	if (archived.kind !== "unavailable") return null;
	return (
		<PlaceNote
			Icon={NeurologyIcon}
			line={t("unseen")}
			name="unseen"
			title={t(isGlobal ? "kindGlobal" : "kindTitle")}
		/>
	);
}

const NOTHING = [] as const;

function Archived({
	session,
	parent,
	isGlobal,
}: {
	readonly session: SessionId;
	readonly parent: WorkspaceId;
	readonly isGlobal: boolean;
}) {
	const { t } = useMessages(messages);
	const hold = useWorkspace(parent, NOTHING);
	const move = hold.kind === "ready" ? hold.held.can.move : undefined;
	const restoring = useAction(move);
	return (
		<PlaceNote
			act={
				move && {
					label: t("restore"),
					pending: restoring.pending,
					run: () =>
						void restoring.run((ctx) => move.archiveWorkspace({ workspace: session, archived: false }, ctx)),
				}
			}
			error={restoring.error}
			Icon={ArchiveIcon}
			line={t("archivedLine")}
			name="archived"
			title={t(isGlobal ? "isArchivedGlobal" : "isArchived")}
		/>
	);
}

/** Nothing to fill in: what it is, and what would keep it from working. Its server lets only an owner make it. */
export const StandingMake = (props: MakeProps<Record<never, never>>) => <Make {...props} words={PROJECT} />;
export const GlobalMake = (props: MakeProps<Record<never, never>>) => <Make {...props} words={GLOBAL} />;
const PROJECT = { about: "makeLine", noModel: "makeNoModel" } as const;
const GLOBAL = { about: "globalMakeLine", noModel: "globalNoModel" } as const;

function Make({
	workspace,
	onState,
	words,
}: MakeProps<Record<never, never>> & { readonly words: typeof PROJECT | typeof GLOBAL }) {
	const { t } = useMessages(messages);
	const me = useMe();
	const owner = useOwner();
	const nearest = useNearestDefaults(workspace);
	const known = me !== undefined;
	useMakeState(
		onState,
		() =>
			owner ? { kind: "ready", input: {} } : known ? { kind: "missing", line: t("ownerOnly") } : { kind: "waiting" },
		[owner, known, t],
	);
	return (
		<>
			<RowNote>{t(words.about)}</RowNote>
			{nearest.kind === "ready" && !nearest.defaults?.model ? <RowNote>{t(words.noModel)}</RowNote> : null}
		</>
	);
}
