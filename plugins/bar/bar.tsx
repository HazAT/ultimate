// The bar: every plugin's items in one line along the bottom of the page.
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	PageConnection,
	Popover,
	useMessages,
	useNarrowViewport,
	usePageView,
	usePopup,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Guard } from "../shared/guard.tsx";
import { phonePanel, usePhonePlace } from "../shared/phone-panel.ts";
import styles from "./bar.module.css";
import { type BarItem, BarItems } from "./contract.web.ts";
import { InPanel } from "./item.tsx";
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
			{narrow && place !== undefined ? <span className={styles.project}>{place.name}</span> : null}
			<div className={styles.right}>
				{here
					.filter(({ side }) => side === "right")
					.toReversed()
					.map(draw)}
				{more.length > 0 ? <More>{more.map(draw)}</More> : null}
			</div>
		</section>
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
						<InPanel value={narrow}>{children}</InPanel>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
