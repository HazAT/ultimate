// Groups of projects in the sidebar, each person's own (a preference: the same on all their devices), folded on each
// device by itself. A group is a row as a project's is, its sign the colours of its projects. A project is dragged onto
// another to make a group of the two, onto a group to join it, onto "Projects" to leave it; a group is dragged up or
// down among the groups. On a phone, where the page gets no drag, the project's ⋯ has "Group…" instead.
import { IconButton } from "@earendil-works/elanor-react";
import { bool, type Context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	ChoiceRow,
	DeleteIcon,
	EditIcon,
	ErrorLine,
	InputRow,
	KeyboardArrowDownIcon,
	LayersIcon,
	Menu,
	MoreHorizIcon,
	RowList,
	RowSheet,
	useAction,
	useMessages,
	useNarrowViewport,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import {
	type CSSProperties,
	createContext,
	type ReactNode,
	type RefObject,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Count, NewsDot } from "./marks.tsx";
import { messages } from "./messages.ts";
import { shellPlugin } from "./plugin.ts";
import { type Group, ProjectGroups } from "./preferences.ts";
import styles from "./project-groups.module.css";
import type { Ours } from "./projects.ts";
import rail from "./rail.module.css";

/** Whether a group is folded: per person on this device, by the group's id. */
const GroupFolded = shellPlugin.pageSlot<boolean>("project-group", {
	initial: false,
	stored: { version: 1, schema: bool() },
});

/** `project` out of every group; a group left empty goes. */
const out = (groups: readonly Group[], project: WorkspaceId): Group[] =>
	groups
		.map((each) => ({ ...each, projects: each.projects.filter((one) => one !== project) }))
		.filter(({ projects }) => projects.length > 0);

/** `project` into the group `id`, out of any other. */
const into = (groups: readonly Group[], project: WorkspaceId, id: string): Group[] =>
	groups
		.map((each) => {
			const others = each.projects.filter((one) => one !== project);
			return { ...each, projects: each.id === id ? [...others, project] : others };
		})
		.filter(({ projects }) => projects.length > 0);

/** A new group of `projects`, first among the groups, out of any other. */
const made = (groups: readonly Group[], group: Group): Group[] => [
	group,
	...group.projects.reduce<readonly Group[]>(out, groups),
];

/** The group `id` just before or after the group `next`. */
const moved = (groups: readonly Group[], id: string, next: string, after: boolean): Group[] => {
	const group = groups.find((each) => each.id === id);
	const rest = groups.filter((each) => each.id !== id);
	const at = rest.findIndex((each) => each.id === next);
	return group === undefined || at < 0 ? [...groups] : rest.toSpliced(after ? at + 1 : at, 0, group);
};

const renamed = (groups: readonly Group[], id: string, name: string): Group[] =>
	groups.map((each) => (each.id === id ? { ...each, name } : each));

/** A group's id: only this person's groups need to tell them apart. */
const newId = () => crypto.randomUUID().slice(0, 8);

export type Groups = {
	readonly groups: readonly Group[];
	/** Changes the groups: shown at once, saved for all of this person's devices. */
	readonly edit: (change: (groups: readonly Group[]) => Group[]) => void;
	/** The group whose name is a field now. */
	readonly renaming: string | undefined;
	readonly rename: (id: string | undefined) => void;
	readonly error: string | undefined;
};

/** This person's groups, and a change shown before the server has it: the next change starts from it. */
export function useGroups(): Groups {
	const [saved, save] = usePreference(ProjectGroups);
	const [guess, setGuess] = useState<readonly Group[]>();
	const [renaming, rename] = useState<string>();
	const latest = useRef<readonly Group[]>(saved);
	latest.current = guess ?? saved;
	const action = useAction();
	const { overlap } = action;
	const edit = useCallback(
		(change: (groups: readonly Group[]) => Group[]) => {
			const next = change(latest.current);
			latest.current = next;
			setGuess(next);
			// Chord settles the call once the saved value reached the page: the guess goes then, whatever the answer.
			void overlap((ctx: Context) => save(next, ctx)).then(() =>
				setGuess((now) => (now === next ? undefined : now)),
			);
		},
		[overlap, save],
	);
	return useMemo(
		() => ({ groups: guess ?? saved, edit, renaming, rename, error: action.error }),
		[guess, saved, edit, renaming, action.error],
	);
}

/** A project's state as its folded group shows it. */
export type Sum = { readonly working: boolean; readonly waits: number; readonly news: boolean };
/** Where a project in a group tells its state. */
export const SumTo = createContext<((project: WorkspaceId, sum: Sum | undefined) => void) | undefined>(undefined);

/** Tells the group `project` stands in its state. */
export function useTellGroup(project: WorkspaceId, { working, waits, news }: Sum): void {
	const tell = useContext(SumTo);
	useEffect(() => tell?.(project, { working, waits, news }), [tell, project, working, waits, news]);
	useEffect(() => () => tell?.(project, undefined), [tell, project]);
}

type GroupProps = {
	readonly group: Group;
	readonly groups: Groups;
	/** Its projects this person sees, in the sidebar's order. */
	readonly members: readonly Ours[];
	/** The project the page is in: it shows when its group is folded, too. */
	readonly here: WorkspaceId | undefined;
	readonly block: (project: Ours, shut: boolean) => ReactNode;
};

/** A group: its row, then its projects. */
export function GroupBlock({ group, groups, members, here, block }: GroupProps) {
	const [folded, setFolded] = usePageSlot(GroupFolded, group.id);
	const [sums, setSums] = useState<ReadonlyMap<WorkspaceId, Sum>>(new Map());
	const tell = useCallback(
		(project: WorkspaceId, sum: Sum | undefined) =>
			setSums((now) => {
				const was = now.get(project);
				if (sum === undefined) {
					if (was === undefined) return now;
					const left = new Map(now);
					left.delete(project);
					return left;
				}
				if (was?.working === sum.working && was.waits === sum.waits && was.news === sum.news) return now;
				return new Map(now).set(project, sum);
			}),
		[],
	);
	const all = [...sums.values()];
	return (
		<div className={styles.group} data-ultimate-group={group.id}>
			<GroupHead
				folded={folded}
				group={group}
				groups={groups}
				hues={members.map(({ look }) => look.hue)}
				onFold={setFolded}
				sum={{
					working: all.some(({ working }) => working),
					waits: all.reduce((sum, { waits }) => sum + waits, 0),
					news: all.filter(({ news }) => news).length,
				}}
			/>
			<SumTo value={tell}>
				{members.map((project) => block(project, folded && project.row.workspace !== here))}
			</SumTo>
		</div>
	);
}

type HeadProps = {
	readonly group: Group;
	readonly groups: Groups;
	readonly hues: readonly number[];
	readonly folded: boolean;
	readonly onFold: (folded: boolean) => void;
	readonly sum: { readonly working: boolean; readonly waits: number; readonly news: number };
};

/**
 * A group's row, laid out as a project's: its sign the colours of its projects, the caret in its place on a hover; its
 * name; at its end, folded, what its projects have for this person, then how many it holds, and ⋯ in that number's place
 * on a hover (on a phone always, after it). A press anywhere but ⋯ folds it.
 */
function GroupHead({ group, groups, hues, folded, onFold, sum }: HeadProps) {
	const { t } = useMessages(messages);
	const renaming = groups?.renaming === group.id;
	const shown = hues.slice(0, 4);
	const mosaic = (
		<span aria-hidden className={styles.mosaic} data-count={shown.length}>
			{shown.map((hue, at) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: a colour's place, which another project may take.
				<span key={at} style={{ "--hue": hue } as CSSProperties} />
			))}
		</span>
	);
	const name = (name: string | undefined) => {
		groups.rename(undefined);
		if (name !== undefined && name !== group.name) groups.edit((now) => renamed(now, group.id, name));
	};
	if (renaming)
		return (
			<div className={styles.head} data-ultimate-group-head={group.id}>
				<span className={styles.lead}>{mosaic}</span>
				<NameField name={group.name} onDone={name} />
			</div>
		);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: the fold is its button; a press elsewhere on the row is a shortcut.
		// biome-ignore lint/a11y/useKeyWithClickEvents: the fold is its button, which the keyboard reaches.
		<div
			className={styles.head}
			data-ultimate-group-head={group.id}
			draggable
			onClick={(event) => {
				// The second press of a double click renames: it folds nothing. Nor does ⋯, nor its menu or sheet, whose presses
				// come here through React from outside the row.
				const { target, currentTarget } = event;
				if (event.detail > 1 || !(target instanceof Element) || !currentTarget.contains(target)) return;
				if (!target.closest("[data-ultimate-group-more]")) onFold(!folded);
			}}
			onDoubleClick={(event) => {
				if (!(event.target as Element).closest(`.${styles.name}`)) return;
				// Its first press folded or unfolded it: that goes back.
				onFold(!folded);
				groups.rename(group.id);
			}}
			title={t("groupHint")}
		>
			<IconButton
				aria-expanded={!folded}
				aria-label={t(folded ? "groupShow" : "groupHide", group.name)}
				className={styles.lead}
				data-ultimate-group-fold=""
				density="compact"
				hierarchy="tertiary"
				onClick={(event) => {
					event.stopPropagation();
					onFold(!folded);
				}}
			>
				{mosaic}
				<span aria-hidden className={styles.caret}>
					<KeyboardArrowDownIcon />
				</span>
			</IconButton>
			<span className={styles.name}>{group.name}</span>
			<span className={styles.end}>
				<span className={rail.headEnd}>
					{folded && sum.working ? (
						<span
							aria-label={t("someoneWorks")}
							className={`${rail.square} ${styles.working}`}
							data-working=""
							role="img"
						/>
					) : null}
					{folded ? <Count of={sum.waits} /> : null}
					<span className={styles.number}>{hues.length}</span>
					{folded && sum.news > 0 ? <NewsDot label={t("toRead", sum.news)} /> : null}
				</span>
				<GroupMore group={group} groups={groups} />
			</span>
		</div>
	);
}

/** A group's ⋯: Rename, and Remove group, which puts its projects back under "Projects". A menu, on a phone a sheet. */
function GroupMore({ group, groups }: { readonly group: Group; readonly groups: Groups }) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const [open, setOpen] = useState(false);
	const remove = () => groups.edit((now) => now.filter(({ id }) => id !== group.id));
	const trigger = {
		"aria-label": t("groupActions", group.name),
		className: styles.more,
		"data-ultimate-group-more": "",
		hierarchy: "tertiary",
	} as const;
	if (narrow)
		return (
			<>
				<IconButton {...trigger} aria-haspopup="dialog" onClick={() => setOpen(true)}>
					<MoreHorizIcon />
				</IconButton>
				{open ? (
					<RowSheet
						data={{ "data-ultimate-group-sheet": group.id }}
						Icon={LayersIcon}
						line={t("groupLine")}
						onClose={() => setOpen(false)}
						onRename={async (name) => {
							if (name.trim() !== "") groups.edit((now) => renamed(now, group.id, name.trim()));
						}}
						title={group.name}
					>
						{({ close, rename }) => (
							<RowList>
								<ActionRow Icon={EditIcon} label={t("groupRename")} onChoose={rename} plain />
								<ActionRow
									danger
									Icon={DeleteIcon}
									label={t("groupRemove")}
									onChoose={() => {
										remove();
										close();
									}}
								/>
							</RowList>
						)}
					</RowSheet>
				) : null}
			</>
		);
	return (
		<Menu.Root>
			<Menu.Trigger render={<IconButton {...trigger} density="compact" />}>
				<MoreHorizIcon />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="end" sideOffset={4}>
					<Menu.Popup data-ultimate-group-menu={group.id}>
						<Menu.Item
							data-ultimate-group-rename=""
							icon={<EditIcon />}
							onClick={() => setTimeout(() => groups.rename(group.id))}
						>
							{t("groupRename")}
						</Menu.Item>
						<Menu.Item
							className={styles.danger}
							data-ultimate-group-remove=""
							icon={<DeleteIcon />}
							onClick={remove}
						>
							{t("groupRemove")}
						</Menu.Item>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

/** A group's name as a field: Enter or leaving it saves, Escape keeps the name. */
function NameField({ name, onDone }: { readonly name: string; readonly onDone: (name: string | undefined) => void }) {
	const { t } = useMessages(messages);
	const [text, setText] = useState(name);
	const done = useRef(false);
	const end = (name: string | undefined) => {
		if (done.current) return;
		done.current = true;
		onDone(name);
	};
	return (
		<input
			aria-label={t("groupName")}
			className={styles.field}
			data-ultimate-group-name=""
			// biome-ignore lint/a11y/noAutofocus: it opens because the person asked to type a name.
			autoFocus
			onBlur={() => end(text.trim() || undefined)}
			onChange={(event) => setText(event.target.value)}
			onFocus={(event) => event.target.select()}
			onKeyDown={(event) => {
				if (event.key === "Enter") end(text.trim() || undefined);
				else if (event.key === "Escape") {
					event.stopPropagation();
					end(undefined);
				}
			}}
			value={text}
		/>
	);
}

/** What is dragged in the sidebar now: a project or a group. Kept here, as a drag's data can't be read before the drop. */
type Dragged = { readonly project: WorkspaceId } | { readonly group: string };

/** What a drop there would do, as the sidebar shows it while dragging. */
type Drop =
	| { readonly kind: "pair"; readonly target: Element; readonly project: WorkspaceId }
	| { readonly kind: "into"; readonly target: Element; readonly group: string }
	| { readonly kind: "out"; readonly target: Element }
	| { readonly kind: "before" | "after"; readonly target: Element; readonly group: string };

const DROP = "data-ultimate-drop";
const PROJECT_HEAD = "[data-ultimate-project-head]";

/**
 * Dragging in `nav`: a project by its name's row (Pi Roam's own drag, which carries its mention into a chat, too), a group by
 * its row. The row a drop would change says so, until the drag ends. `dragging` is whether a project of a group is dragged:
 * then "Projects" shows, to drop it out.
 */
export function useGroupDrag(nav: RefObject<HTMLElement | null>, groups: Groups, pairName: string): boolean {
	const [outward, setOutward] = useState(false);
	const now = useRef(groups);
	now.current = groups;
	useEffect(() => {
		const element = nav.current;
		if (element === null) return;
		let dragged: Dragged | undefined;
		let drop: Drop | undefined;
		const show = (next: Drop | undefined) => {
			if (drop?.target === next?.target && drop?.kind === next?.kind) return;
			drop?.target.removeAttribute(DROP);
			drop = next;
			next?.target.setAttribute(DROP, next.kind);
		};
		const groupOf = (project: WorkspaceId) =>
			now.current.groups.find(({ projects }) => projects.includes(project))?.id;
		// After Pi Roam's own handler, which allows a copy alone: the window hears it last.
		const started = (event: DragEvent) => {
			const target = event.target instanceof Element ? event.target : null;
			if (target === null || !element.contains(target) || event.dataTransfer === null) return;
			const group = target.closest<HTMLElement>("[data-ultimate-group-head]")?.dataset.ultimateGroupHead;
			const project = target.closest(PROJECT_HEAD)?.closest<HTMLElement>("[data-ultimate-project]")?.dataset
				.ultimateProject as WorkspaceId | undefined;
			if (group !== undefined) {
				dragged = { group };
				event.dataTransfer.setData("text/plain", target.textContent ?? "");
				event.dataTransfer.effectAllowed = "move";
			} else if (project !== undefined && target.closest("[data-coding-row]")) {
				dragged = { project };
				event.dataTransfer.effectAllowed = "copyMove";
				if (groupOf(project) !== undefined) setOutward(true);
			}
		};
		const where = (event: DragEvent): Drop | undefined => {
			const at = event.target instanceof Element ? event.target : null;
			if (dragged === undefined || at === null) return undefined;
			const head = at.closest<HTMLElement>("[data-ultimate-group-head]");
			const id = head?.dataset.ultimateGroupHead;
			if ("group" in dragged) {
				if (head === null || id === undefined || id === dragged.group) return undefined;
				// The line goes above or below the whole group, where it would stand.
				const whole = head.closest("[data-ultimate-group]") ?? head;
				const { top, height } = head.getBoundingClientRect();
				return { kind: event.clientY < top + height / 2 ? "before" : "after", target: whole, group: id };
			}
			const from = groupOf(dragged.project);
			if (head !== null && id !== undefined)
				return id === from ? undefined : { kind: "into", target: head, group: id };
			if (from !== undefined) {
				const loose = at.closest("[data-ultimate-loose]");
				if (loose !== null) return { kind: "out", target: loose };
			}
			const onto = at.closest(PROJECT_HEAD);
			const project = onto?.closest<HTMLElement>("[data-ultimate-project]")?.dataset.ultimateProject as
				| WorkspaceId
				| undefined;
			if (onto == null || project === undefined || project === dragged.project) return undefined;
			const to = groupOf(project);
			if (to === undefined) return { kind: "pair", target: onto, project };
			if (to === from) return undefined;
			const its = element.querySelector(`[data-ultimate-group-head="${to}"]`);
			return its === null ? undefined : { kind: "into", target: its, group: to };
		};
		const over = (event: DragEvent) => {
			const next = where(event);
			show(next);
			if (next === undefined || event.dataTransfer === null) return;
			event.preventDefault();
			event.dataTransfer.dropEffect = event.dataTransfer.effectAllowed === "move" ? "move" : "copy";
		};
		// A `dragleave` names no element it goes to, and comes for each one left: what is shown goes once the pointer is out of the sidebar.
		const left = ({ clientX: x, clientY: y }: DragEvent) => {
			const { left, right, top, bottom } = element.getBoundingClientRect();
			if (x < left || x >= right || y < top || y >= bottom) show(undefined);
		};
		const dropped = (event: DragEvent) => {
			const at = drop;
			const what = dragged;
			// A project's row moves into another group and is drawn anew: the drag's end comes to a row no longer on the page.
			ended();
			if (at === undefined || what === undefined) return;
			event.preventDefault();
			const { edit } = now.current;
			if ("group" in what) {
				if (at.kind !== "before" && at.kind !== "after") return;
				edit((groups) => moved(groups, what.group, at.group, at.kind === "after"));
			} else if (at.kind === "into") edit((groups) => into(groups, what.project, at.group));
			else if (at.kind === "out") edit((groups) => out(groups, what.project));
			else if (at.kind === "pair") {
				const id = newId();
				edit((groups) => made(groups, { id, name: pairName, projects: [at.project, what.project] }));
				// Once the drop is done: a field that came during it would lose the focus at once.
				setTimeout(() => now.current.rename(id));
			}
		};
		const ended = () => {
			show(undefined);
			dragged = undefined;
			setOutward(false);
		};
		window.addEventListener("dragstart", started);
		element.addEventListener("dragover", over);
		element.addEventListener("dragleave", left);
		element.addEventListener("drop", dropped);
		window.addEventListener("dragend", ended);
		return () => {
			window.removeEventListener("dragstart", started);
			element.removeEventListener("dragover", over);
			element.removeEventListener("dragleave", left);
			element.removeEventListener("drop", dropped);
			window.removeEventListener("dragend", ended);
			show(undefined);
		};
	}, [nav, pairName]);
	return outward;
}

/** The project whose ⋯ opened "Group…". */
const Opened = shellPlugin.pageSlot<WorkspaceId | null>("project-group-sheet", { initial: null });
export const useGroupSheet = () => usePageSlot(Opened);

/** "Group…": into which group the project goes, out of all, or into a new one; and its group's name. The phone's way. */
export function GroupSheet({ groups, ours }: { readonly groups: Groups; readonly ours: readonly Ours[] }) {
	const { t } = useMessages(messages);
	const [opened, open] = useGroupSheet();
	const [name, setName] = useState("");
	const [title, setTitle] = useState("");
	const project = ours.find(({ row }) => row.workspace === opened);
	if (project === undefined) return null;
	const id = project.row.workspace;
	const current = groups.groups.find(({ projects }) => projects.includes(id));
	const close = () => {
		open(null);
		setName("");
		setTitle("");
	};
	return (
		<RowSheet
			data={{ "data-ultimate-group-sheet": "" }}
			Icon={LayersIcon}
			line={t("groupLine")}
			onClose={close}
			title={project.row.name}
		>
			{({ close: done }) => (
				<>
					<RowList>
						{groups.groups.map((group) => (
							<ChoiceRow
								current={group.id === current?.id}
								Icon={undefined}
								key={group.id}
								name={group.name}
								onChoose={() => {
									groups.edit((now) => into(now, id, group.id));
									done();
								}}
							/>
						))}
						<ChoiceRow
							current={current === undefined}
							Icon={undefined}
							name={t("noGroup")}
							onChoose={() => {
								groups.edit((now) => out(now, id));
								done();
							}}
						/>
						<InputRow
							label={t("newGroup")}
							onChange={setName}
							onSubmit={() => {
								if (name.trim() === "") return;
								groups.edit((now) => made(now, { id: newId(), name: name.trim(), projects: [id] }));
								done();
							}}
							placeholder={t("groupName")}
							value={name}
						/>
					</RowList>
					{current === undefined ? null : (
						<RowList>
							<InputRow
								label={t("renameGroup")}
								onChange={setTitle}
								onSubmit={() => {
									if (title.trim() === "") return;
									groups.edit((now) => renamed(now, current.id, title.trim()));
									done();
								}}
								placeholder={current.name}
								value={title}
							/>
						</RowList>
					)}
				</>
			)}
		</RowSheet>
	);
}

/** A failed save of the groups, below them. */
export function GroupsError({ groups }: { readonly groups: Groups }) {
	return groups.error === undefined ? null : <ErrorLine text={groups.error} />;
}
