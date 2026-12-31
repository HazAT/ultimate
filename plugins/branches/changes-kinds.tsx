// On top of Pi Roam's Changes pane: what kinds of change there are, code, tests, Markdown and patches, each unfolding to its
// files. The pane has no place for a part of ours, but it begins with a part that can be replaced: the choice of the
// conversation, which other panes have too. A file's press is one in the pane's own list, found by its `data-vcs-…` names:
// where one of them changes, a press does nothing and the pane is as before.
import type { ChangedFile } from "@earendil-works/pi-roam/v1/vcs";
import { ChevronRightIcon, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import type { ConversationPickerProps } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComponentType, useLayoutEffect, useRef, useState } from "react";
import { guarded } from "../shared/guard.tsx";
import { Section, SectionCard } from "../shared/section-card.tsx";
import styles from "./changes.module.css";
import { startFolded } from "./changes-folded.ts";
import { WrapKey } from "./changes-wrap.tsx";
import { KINDS, kindOf, placesOf } from "./kinds.ts";
import { Lines } from "./lines-changed.tsx";
import { messages } from "./messages.ts";
import { sumOf, useChanges } from "./use-changes.ts";

type Props = ConversationPickerProps & { readonly BuiltIn: ComponentType<ConversationPickerProps> };

export function PickerWithKinds({ BuiltIn, ...props }: Props) {
	return (
		<>
			<BuiltIn {...props} />
			<InChanges {...props} />
		</>
	);
}

const InChanges = guarded("the kinds of changes", ({ session, value }: ConversationPickerProps) => {
	const at = useRef<HTMLSpanElement>(null);
	const [pane, setPane] = useState<Element>();
	useLayoutEffect(() => {
		const around = at.current?.parentElement;
		if (!around) return;
		// It comes once the repository is read, and never in another pane.
		let now: Element | undefined;
		let stop: (() => void) | undefined;
		const look = () => {
			const found = around.querySelector(":scope > [data-vcs-pane]") ?? undefined;
			if (found === now) return;
			stop?.();
			now = found;
			stop = found && startFolded(found);
			setPane(found);
		};
		look();
		const observer = new MutationObserver(look);
		observer.observe(around, { childList: true });
		return () => {
			observer.disconnect();
			stop?.();
		};
	}, []);
	return (
		<>
			<span hidden ref={at} />
			{pane === undefined ? null : (
				<>
					<Kinds conversation={value} key={value} pane={pane} session={session} />
					<WrapKey pane={pane} />
				</>
			)}
		</>
	);
});

function Kinds({
	session,
	conversation,
	pane,
}: Pick<ConversationPickerProps, "session"> & {
	readonly conversation: ConversationPickerProps["value"];
	readonly pane: Element;
}) {
	const { t } = useMessages(messages);
	const { changes, read } = useChanges(session, conversation);
	const narrow = useNarrowViewport();
	const [open, setOpen] = useState(true);
	const [chosen, setChosen] = useState<string>();
	useLayoutEffect(() => {
		const refreshed = ({ target }: Event) => {
			if ((target as Element).closest("[data-vcs-refresh]")) read();
		};
		pane.addEventListener("click", refreshed);
		return () => pane.removeEventListener("click", refreshed);
	}, [pane, read]);
	if (changes === undefined || changes.files.length + changes.folders.length === 0) return null;
	const byKind = Map.groupBy(changes.files, ({ path }) => kindOf(path));
	const press = (path: string) => {
		setChosen(path);
		// There it would leave the file no room.
		if (narrow) setOpen(false);
		void reveal(pane, path);
	};
	return (
		<SectionCard className={styles.kinds} data-ultimate-kinds="">
			<button aria-expanded={open} className={styles.head} onClick={() => setOpen(!open)} type="button">
				<ChevronRightIcon />
				<span className={styles.since}>{changes.base === "" ? t("uncommitted") : t("since", changes.base)}</span>
				<Counts {...sumOf(changes.files, changes.folders)} />
			</button>
			<div hidden={!open}>
				{KINDS.map((kind) => {
					const files = byKind.get(kind);
					if (files === undefined) return null;
					const places = placesOf(files);
					const sum = sumOf(files);
					return (
						<Section
							detail={places.map(({ folder }) => folder || "/").join(", ")}
							end={<Counts {...sum} />}
							key={kind}
							label={t(`kind_${kind}`)}
						>
							{places.map(({ folder, files }) => (
								<div className={styles.folder} key={folder}>
									{places.length === 1 ? null : (
										<div className={styles.folderHead}>
											<span title={folder}>{folder || "/"}</span>
											<Counts {...sumOf(files)} />
										</div>
									)}
									{files.map((file) => (
										<FileRow
											chosen={file.path === chosen}
											file={file}
											key={file.path}
											name={folder === "" ? file.path : file.path.slice(folder.length + 1)}
											onPress={press}
										/>
									))}
								</div>
							))}
						</Section>
					);
				})}
				{changes.folders.length === 0 ? null : (
					<Section
						detail={changes.folders.map(({ path }) => path).join(", ")}
						end={<Counts {...sumOf([], changes.folders)} />}
						label={t("newFolders")}
					>
						{changes.folders.map((folder) => (
							<div className={styles.folderHead} key={folder.path}>
								<span title={folder.path}>{folder.path}</span>
								<Counts {...sumOf([], [folder])} />
							</div>
						))}
					</Section>
				)}
				{changes.cut ? <p className={styles.cut}>{t("changesCut")}</p> : null}
			</div>
		</SectionCard>
	);
}

function Counts(sum: ReturnType<typeof sumOf>) {
	const { t } = useMessages(messages);
	return (
		<span className={styles.counts}>
			{sum.added + sum.removed === 0 ? null : <span className={styles.files}>{t("filesCount", sum.files)}</span>}
			<Lines {...sum} />
		</span>
	);
}

type FileRowProps = {
	readonly file: ChangedFile;
	readonly name: string;
	readonly chosen: boolean;
	readonly onPress: (path: string) => void;
};

function FileRow({ file, name, chosen, onPress }: FileRowProps) {
	const { t } = useMessages(messages);
	const { path, previous, status, additions, deletions, binary } = file;
	const word = status === "modified" ? (binary ? "file_binary" : undefined) : (`file_${status}` as const);
	return (
		<button
			aria-current={chosen || undefined}
			className={styles.file}
			data-ultimate-file={path}
			onClick={() => onPress(path)}
			title={previous === undefined ? path : `${previous} → ${path}`}
			type="button"
		>
			<span className={styles.name}>
				<bdi>{name}</bdi>
			</span>
			{word === undefined ? null : <span className={styles.status}>{t(word)}</span>}
			<span className={styles.counts}>
				{additions === 0 ? null : <span className={styles.added}>+{additions}</span>}
				{deletions === 0 ? null : <span className={styles.removed}>−{deletions}</span>}
			</span>
		</button>
	);
}

/** How often a press is tried, and the pause between, in ms: the pane may read its files first. */
const TRIES = 50;
const PAUSE = 100;
/** Counts the presses: a later one ends those before it. */
let presses = 0;

/** Has the pane show file `path`, as a press in its own list does. */
async function reveal(pane: Element, path: string): Promise<void> {
	const press = ++presses;
	const click = (found: string) => pane.querySelector<HTMLElement>(found)?.click();
	// Our numbers are of the whole branch: a commit's file is not among what isn't committed.
	click('[data-vcs-scope="branch"][aria-pressed="false"]');
	let pressed = false;
	for (let tried = 0; tried < TRIES; tried++) {
		// First of all the pane draws what was just pressed: until then the file's row is the one of another list.
		await new Promise((resolve) => setTimeout(resolve, PAUSE));
		if (press !== presses || !pane.isConnected) return;
		if (tried === 0) click('[data-vcs-all][aria-pressed="false"]');
		// It takes no press while it reads.
		if (tried === 0 || pane.querySelector("[data-vcs-file-list][data-stale]") !== null) continue;
		const row = pane.querySelector<HTMLElement>(`[data-vcs-tree-file="${CSS.escape(path)}"]`);
		if (row !== null) {
			if (pressed && row.ariaCurrent === "true") return;
			row.click();
			pressed = true;
		} else {
			const closed = [...pane.querySelectorAll<HTMLElement>('[data-vcs-tree-folder][aria-expanded="false"]')];
			closed.find(({ dataset }) => path.startsWith(`${dataset.vcsTreeFolder}/`))?.click();
			// Changed since the pane read it.
			if (tried === TRIES / 5) click("[data-vcs-refresh]");
		}
	}
}
