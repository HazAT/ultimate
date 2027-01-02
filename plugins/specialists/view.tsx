// The specialists' page: one of them at a time, with what it has, its text and what it remembers.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Collapsible } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	plugin,
	RowNote,
	type ThingViewProps,
	useAction,
	useMessages,
	usePageSlot,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { TitledPage } from "@earendil-works/pi-roam/v1/web/things";
import { useEffect, useState } from "react";
import { MemoryIndex } from "../agent/contract.web.ts";
import { Chevron } from "../shared/icons.tsx";
import { type Specialist, type SpecialistsKind, supplierOf } from "./contract.ts";
import { messages } from "./messages.ts";
import { SignOf, SpecialistSign } from "./signs.tsx";
import { useStart } from "./use-start.ts";
import styles from "./view.module.css";

/** Which one the page of a project shows, by its id; empty: the first. For the page's life. */
export const Shown = plugin("ultimate.specialists").pageSlot<string>("shown", { initial: "" });

export const READ = ["specialists", "models", "by"] as const;
type Props = ThingViewProps<typeof SpecialistsKind, typeof READ>;

/** Its name; of one whose file never was right, the file's. */
const nameOf = ({ id, is }: Pick<Specialist, "id" | "is">) => is?.name ?? id;
const fileOf = (id: string) => `.pi/specialists/${id}.md`;

export function SpecialistsPage({ held, workspace }: Props) {
	const { t } = useMessages(messages);
	const { specialists } = held.data;
	const [shown, setShown] = usePageSlot(Shown, workspace);
	const one = specialists.find(({ id }) => id === shown) ?? specialists[0];
	if (one === undefined)
		return (
			<TitledPage Icon={SignOfStar} subtitle={t("intro")} title={t("kindTitle")}>
				<RowNote>{t("none")}</RowNote>
			</TitledPage>
		);
	const Icon = () => <SignOf sign={one.is?.sign} />;
	return (
		<TitledPage
			Icon={Icon}
			subtitle={one.is?.description ?? supplierOf(held.data.by, one.id) ?? fileOf(one.id)}
			title={nameOf(one)}
		>
			<div className={styles.view} data-ultimate-specialist={one.id}>
				{specialists.length < 2 ? null : (
					<nav aria-label={t("all")} className={styles.all}>
						{specialists.map((each) => (
							<button
								aria-pressed={each === one}
								className={styles.each}
								data-ultimate-key=""
								key={each.id}
								onClick={() => setShown(each.id)}
								type="button"
							>
								<SpecialistSign sign={each.is?.sign} />
								{nameOf(each)}
							</button>
						))}
					</nav>
				)}
				<One held={held} key={one.id} of={one} workspace={workspace} />
			</div>
		</TitledPage>
	);
}
const SignOfStar = () => <SignOf sign="star" />;

function One({
	of: { id, is, fault, gone },
	held,
	workspace,
}: Pick<Props, "held" | "workspace"> & { readonly of: Specialist }) {
	const { t, locale } = useMessages(messages);
	const { edit, memory } = held.can;
	const offered = useSessionModels(workspace, "new");
	const { start, action } = useStart(workspace);
	const by = supplierOf(held.data.by, id);
	return (
		<>
			{fault === null ? null : (
				<div className={styles.fault} data-ultimate-fault="">
					<p>
						{by === undefined ? t("faultIs", fileOf(id)) : t("faultSupplied", by)}{" "}
						{locale?.startsWith("de") ? fault.de : fault.en}
					</p>
					<p>{t(is === null ? "faultNever" : "faultGoesOn")}</p>
				</div>
			)}
			{gone ? <p className={styles.quiet}>{by === undefined ? t("gone") : t("notSupplied", by)}</p> : null}
			{is === null || gone || start === undefined ? null : (
				<div>
					<Button data-ultimate-start={id} onClick={() => start(id)} pending={action.pending}>
						{t("newChat")}
					</Button>
					<ErrorLine text={action.error} />
				</div>
			)}
			{is === null ? null : (
				<section>
					<h2 className={styles.kind}>{t("may")}</h2>
					<dl className={styles.has}>
						<Row name={t("skills")} of={is.skills} none={t("noSkills")} />
						<Row name={t("tools")} none="" of={[...is.files, ...is.tools]} />
						<Row name={t("writes")} none={t("noWrites")} of={is.writes} />
						<Row
							name={t("family")}
							none={t("familyDefault")}
							of={modelOf(held.data.models, id, is.family, offered)}
						/>
					</dl>
					<p className={styles.quiet}>{t("always")}</p>
					<p className={styles.quiet}>{t(is.writes.length === 0 ? "noWritesNote" : "writesNote")}</p>
				</section>
			)}
			{is === null || edit === undefined ? null : <Told by={by} edit={edit} id={id} />}
			<section>
				<h2 className={styles.kind}>{t("memory")}</h2>
				<p className={styles.quiet}>{t("memoryLine")}</p>
				<Memories edit={edit} id={id} memory={memory} />
			</section>
		</>
	);
}

/** Set for the project on the Agents page, by the name the model picker shows, else its file's family. */
const modelOf = (
	set: Props["held"]["data"]["models"],
	id: Specialist["id"],
	family: string | null,
	offered: ReturnType<typeof useSessionModels>,
) => {
	const model = Object.hasOwn(set, id) ? set[id] : undefined;
	if (model === undefined) return family === null ? [] : [family];
	const known =
		offered.kind === "ready"
			? offered.rows
					.find(({ provider }) => provider === model.provider)
					?.models.find((each) => each.model === model.model)
			: undefined;
	return [known === undefined ? model.model : known.reasoning ? `${known.name} · ${model.thinking}` : known.name];
};

function Row({ name, of, none }: { readonly name: string; readonly of: readonly string[]; readonly none: string }) {
	return (
		<div>
			<dt>{name}</dt>
			<dd data-none={of.length === 0 ? "" : undefined}>{of.length === 0 ? none : of.join(", ")}</dd>
		</div>
	);
}

type Can = Props["held"]["can"];

function Memories({ id, memory, edit }: Pick<Can, "memory" | "edit"> & { readonly id: Specialist["id"] }) {
	const { t } = useMessages(messages);
	const all = useWatch(memory?.memories);
	if (memory === undefined || all === null) return <p className={styles.quiet}>{t("memoryRole")}</p>;
	if (all === undefined) return null;
	const index = Object.hasOwn(all, id) ? all[id]! : [];
	if (index.length === 0) return <p className={styles.quiet}>{t("empty")}</p>;
	return (
		<MemoryIndex
			forget={edit && (async (slug, ctx) => void (await edit.forget({ id, slug }, ctx)))}
			forgetLine={t("forgetLine")}
			index={index}
			of={memory}
			read={(slugs, ctx) => memory.readMemories({ id, slugs }, ctx)}
		/>
	);
}

/** Its text, folded: for who may edit here. */
/** `by`: the plugin that supplies it; none for a file. */
function Told({
	id,
	by,
	edit,
}: {
	readonly id: Specialist["id"];
	readonly by: string | undefined;
	readonly edit: NonNullable<Can["edit"]>;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const { overlap, error } = useAction(edit);
	const [text, setText] = useState<string>();
	useEffect(() => {
		if (!open) return;
		let shown = true;
		void overlap((ctx) => edit.text({ id }, ctx)).then((answer) => {
			if (shown && answer.kind === "done") setText(answer.value);
		});
		return () => {
			shown = false;
		};
	}, [open, edit, id, overlap]);
	return (
		<Collapsible.Root onOpenChange={setOpen} open={open}>
			<Collapsible.Trigger className={styles.fold}>
				<Chevron />
				{t("told")}
			</Collapsible.Trigger>
			<Collapsible.Panel>
				<p className={styles.quiet}>{by === undefined ? t("file", fileOf(id)) : t("fileSupplied", by)}</p>
				<div className={styles.told}>
					{error !== undefined ? (
						<ErrorLine text={error} />
					) : text === undefined ? (
						t("loading")
					) : (
						<Markdown text={text} />
					)}
				</div>
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}
