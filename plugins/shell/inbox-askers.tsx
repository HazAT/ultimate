// In Pi Roam's Inbox: which project a request comes from and who asks there, in the place of Pi Roam's own line for it. The
// Inbox has no part for that line, but it draws its rows in a `RowList` and what is opened in a `RequestSheet`, and both can be
// replaced. A row is found by its props, `row` and `source`: where Pi Roam changes them, its own line stays.
import type { RequestView } from "@earendil-works/pi-roam/v1";
import type { RequestSheet } from "@earendil-works/pi-roam/v1/web";
import type { RowListProps } from "@earendil-works/pi-roam/v1/web/kit";
import {
	type ComponentProps,
	type ComponentType,
	cloneElement,
	isValidElement,
	type ReactElement,
	type ReactNode,
} from "react";
import { Label, ProjectSign, UltimateName } from "../branches/contract.web.ts";
import { unmarked } from "../shared/first-words.ts";
import { Guard } from "../shared/guard.tsx";
import { SpecialistSign } from "../specialists/contract.web.ts";
import { type Asker, isElsewhere, useAsker, useKnown, type Who } from "./askers.ts";
import styles from "./inbox-askers.module.css";

type Wraps<Props> = Props & { readonly BuiltIn: ComponentType<Props> };

/** What Pi Roam's row says of where it comes from: `title` in the first line, `by` before it, `context` below. */
type Source = { readonly title: ReactNode; readonly context: string; readonly by: string | undefined };
type Row = ReactElement<{ readonly row: RequestView; readonly source: Source }>;

const isRow = (child: unknown): child is Row => {
	if (!isValidElement<Partial<Row["props"]>>(child)) return false;
	const { row, source } = child.props;
	return typeof row?.request === "string" && typeof row.asker === "string" && typeof source?.context === "string";
};

export function RowsWithAskers({ BuiltIn, ...props }: Wraps<RowListProps>) {
	const { children } = props;
	// Every list of rows on the page comes by here.
	return Array.isArray(children) && children.length > 0 && children.every(isRow) ? (
		<Guard fallback={<BuiltIn {...props} />} what="who asks, in the Inbox's rows">
			<Rows BuiltIn={BuiltIn} {...props} rows={children} />
		</Guard>
	) : (
		<BuiltIn {...props} />
	);
}

function Rows({ BuiltIn, rows, ...props }: Wraps<RowListProps> & { readonly rows: readonly Row[] }) {
	const known = useKnown();
	return (
		<BuiltIn {...props}>
			{rows.map((row) => (
				<Guard fallback={row} key={row.key} what="who asks, in a row of the Inbox">
					<WithAsker known={known} row={row} />
				</Guard>
			))}
		</BuiltIn>
	);
}

function WithAsker({ row, known }: { readonly row: Row; readonly known: ReturnType<typeof useKnown> }) {
	const { row: request, source } = row.props;
	const asker = useAsker(request, known);
	if (asker === undefined) return row;
	const context = asker !== "loading" && isElsewhere(request, asker) ? source.context : "";
	return cloneElement(row, { source: { ...source, title: <AskerLine asker={asker} />, context, by: undefined } });
}

type SheetProps = ComponentProps<typeof RequestSheet>;

export function SheetWithAsker({ BuiltIn, ...props }: Wraps<SheetProps>) {
	const { state, requester } = props;
	if (state.shown === undefined) return <BuiltIn {...props} />;
	// Without a requester it is a card's in a chat, where Pi Roam names the asker in its own words.
	if (requester === undefined)
		return (
			<Guard fallback={<BuiltIn {...props} />} what="who asks, on a card's sheet">
				<SheetOfCard BuiltIn={BuiltIn} {...props} request={state.shown} />
			</Guard>
		);
	return (
		<BuiltIn
			{...props}
			requester={
				<Guard fallback={requester} what="who asks, in the Inbox">
					<Requester request={state.shown}>{requester}</Requester>
				</Guard>
			}
		/>
	);
}

/** A card's sheet names who asks as the Inbox does; one this reader doesn't know of keeps Pi Roam's line. */
function SheetOfCard({ BuiltIn, request, ...props }: Wraps<SheetProps> & { readonly request: RequestView }) {
	const asker = useAsker(request, useKnown());
	if (asker === undefined) return <BuiltIn {...props} />;
	return (
		<BuiltIn
			{...props}
			requester={
				<div data-ultimate-requester="">
					<AskerLine asker={asker} />
				</div>
			}
		/>
	);
}

/** `children`, Pi Roam's lines, keep their sign, the time and the way to the chat (inbox.css). */
function Requester({ request, children }: { readonly request: RequestView; readonly children: ReactNode }) {
	const asker = useAsker(request, useKnown());
	const place = asker && (asker !== "loading" && isElsewhere(request, asker) ? "elsewhere" : "");
	return (
		<div data-ultimate-requester={place}>
			{asker && <AskerLine asker={asker} />}
			{children}
		</div>
	);
}

/** While it loads it keeps its place, empty: another line first would flash. */
function AskerLine({ asker }: { readonly asker: Asker | "loading" }) {
	if (asker === "loading") return <span className={styles.asker} data-ultimate-asker="" />;
	const { project, who } = asker;
	// A project's @ultimate is named as everywhere but the sidebar: its project's sign and name, then the wordmark.
	if (who.kind === "ultimate")
		return (
			<span className={styles.asker} data-ultimate-asker={who.kind}>
				<span className={styles.who}>
					<UltimateName project={project?.workspace} />
				</span>
			</span>
		);
	return (
		<span className={styles.asker} data-ultimate-asker={who.kind}>
			{project && (
				<span className={styles.project} title={project.name}>
					{project.look && <ProjectSign look={project.look} name={project.name} />}
					<span className={styles.name}>{project.name}</span>
				</span>
			)}
			<WhoAsks who={who} />
		</span>
	);
}

function WhoAsks({ who }: { readonly who: Who }) {
	switch (who.kind) {
		case "ultimate":
			return <UltimateName />;
		case "branch": {
			const { branch } = who;
			return branch.topic === "" ? <Named name={branch.title} /> : <Label {...branch} />;
		}
		case "specialist": {
			const { is, id } = who.specialist;
			return (
				<span className={styles.who}>
					<SpecialistSign sign={is?.sign} />
					<Named name={is?.name ?? id} />
				</span>
			);
		}
		case "named":
			return <Named name={unmarked(who.name)} />;
	}
}

const Named = ({ name }: { readonly name: string }) => (
	<span className={styles.name} title={name}>
		{name}
	</span>
);
