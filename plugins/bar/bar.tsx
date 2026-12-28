// The bar: every plugin's items in one line along the bottom of the page.
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	PageConnection,
	Popover,
	useMessages,
	useNarrowViewport,
	usePageView,
	usePopup,
	useRegistry,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ProjectSign, useProjectLooks } from "../branches/contract.web.ts";
import { Guard } from "../shared/guard.tsx";
import { phonePanel, usePhonePlace } from "../shared/phone-panel.ts";
import styles from "./bar.module.css";
import { type BarItem, BarItems } from "./contract.web.ts";
import { CloseDetail, InPanel } from "./item.tsx";
import { messages } from "./messages.ts";

export function Bar() {
	const { t } = useMessages(messages);
	const page = usePageView();
	const narrow = useNarrowViewport();
	const items = useRegistry(BarItems) ?? [];
	const offline = useRegistry(PageConnection) !== "connected";
	const path = page.kind === "app" || page.kind === "target" ? page.path : [];
	const place = path.findLast(({ kind }) => kind === Project.name);
	const project = place?.workspace;
	const row = useRef<HTMLDivElement>(null);
	const [cut, setCut] = useState(0);
	const here = items.filter(({ phone }) => !narrow || phone);
	const left = here.filter(({ side }) => side === "left");
	const right = here.filter(({ side }) => side === "right").toReversed();
	const shown = left.map(({ id }) => id).join();
	// biome-ignore lint/correctness/useExhaustiveDependencies: other items are other elements to look at
	useLayoutEffect(() => {
		const line = row.current;
		if (line === null) return;
		const count = () => {
			const below = [...line.children].filter((each) => (each as HTMLElement).offsetTop - line.offsetTop > 5);
			// What went behind ⋯ is there, not in a line nobody sees.
			for (const each of line.children) each.toggleAttribute("inert", below.includes(each));
			setCut(below.length);
		};
		const observer = new ResizeObserver(count);
		observer.observe(line);
		for (const each of line.children) observer.observe(each);
		return () => observer.disconnect();
	}, [shown]);
	const draw = ({ id, component: Part }: BarItem) => (
		<span className={styles.slot} data-bar-item={id} key={id}>
			<Guard fallback={null} what={`the status bar's ${id}`}>
				<Part project={project} />
			</Guard>
		</span>
	);
	const more = [...items.filter((each) => !here.includes(each)), ...left.slice(left.length - cut)];
	return (
		<section aria-label={t("bar")} className={styles.bar} data-offline={offline || undefined} data-ultimate-bar="">
			<div className={styles.left} ref={row}>
				{left.map(draw)}
			</div>
			{/* On a phone the tabs at the top leave no room for it. */}
			{narrow && place !== undefined ? <Here name={place.name} project={place.workspace} /> : null}
			<div className={styles.right}>
				{right.filter(({ order }) => order >= MORE).map(draw)}
				{more.length > 0 ? <More>{more.map(draw)}</More> : null}
				{right.filter(({ order }) => order < MORE).map(draw)}
			</div>
		</section>
	);
}

/** On the right, an `order` below this stands outside ⋯, at the very end. */
const MORE = 5;

const CHILDREN = ["children"] as const;

/** The project the page is in, with its sign. */
function Here({ project, name }: { readonly project: WorkspaceId; readonly name: string }) {
	const pi = useWorkspace(PI_WORKSPACE, CHILDREN);
	const rows = pi.kind === "ready" ? pi.held.data.children.rows : undefined;
	const projects = useMemo(
		() => (rows ?? []).flatMap(({ kind, workspace }) => (kind === Project.name ? [workspace] : [])),
		[rows],
	);
	const look = useProjectLooks(projects).get(project);
	return (
		<span className={styles.project}>
			{look && <ProjectSign look={look} name={name} />}
			<span>{name}</span>
		</span>
	);
}

function More({ children }: { readonly children: ReactNode }) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const narrow = useNarrowViewport();
	const place = usePhonePlace();
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger aria-label={t("more")} className={styles.item}>
				⋯
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="end" side="top" sideOffset={4} {...place}>
					<Popover.Popup className={`${styles.detail} ${styles.stack} ${phonePanel}`}>
						<CloseDetail value={() => popup.onOpenChange(false)}>
							<InPanel value={narrow}>{children}</InPanel>
						</CloseDetail>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
