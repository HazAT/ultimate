// The project's agents: each a line with its tools that opens to what they allow and to its prompt.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Collapsible } from "@earendil-works/elanor-react";
import { idOf } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	ErrorLine,
	GroupIcon,
	RowList,
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
	usePageSlot,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { TitledPage } from "@earendil-works/pi-roam/v1/web/things";
import { type ComponentProps, type ComponentType, type ReactNode, useEffect, useState } from "react";
import { RepositoryKind } from "../branches/contract.ts";
import { Wordmark } from "../branches/contract.web.ts";
import { Alert, Branch } from "../shared/icons.tsx";
import { UltimateMark } from "../shared/mark.tsx";
import { type Specialist as SpecialistRow, SpecialistsKind } from "../specialists/contract.ts";
import { Shown, SpecialistSign } from "../specialists/contract.web.ts";
import type { Agent, AgentsKind, OwnAgents, ShippedName } from "./agents.ts";
import styles from "./agents-view.module.css";
import { familyOf, type RowName } from "./families.ts";
import { useFamilyModels } from "./families-view.tsx";
import { messages } from "./messages.ts";
import { HelperSign, ROLE_SIGNS } from "./signs.tsx";

type Props = ThingViewProps<typeof AgentsKind, ["family", "own"]>;
type Inspect = Props["held"]["can"]["inspect"];

const SIGNS: Record<ShippedName, ComponentType> = {
	ultimate: () => <UltimateMark />,
	coordinator: Branch,
	...ROLE_SIGNS,
};

const rowOf = (name: ShippedName): RowName | undefined =>
	name === "ultimate" || name === "coordinator" ? name : familyOf(name);

export function AgentsPage({ held, workspace }: Props) {
	const { t, locale } = useMessages(messages);
	const repositories = useThings(workspace, { kind: RepositoryKind });
	const lacksRepository = repositories.kind === "ready" && repositories.rows.length === 0;
	const { family, own } = held.data;
	const { inspect } = held.can;
	const models = useFamilyModels(workspace);
	const link = models.href === undefined ? null : <a href={models.href}>{t("familiesLink")}</a>;
	const list = (agents: readonly Agent[]) => (
		<ul className={styles.list}>
			{agents.map(({ name, purpose, tools, refused }) => {
				const Sign = SIGNS[name];
				return (
					<Line
						inspect={inspect}
						key={name}
						lacks={name === "coordinator" && lacksRepository ? t("needsRepository") : undefined}
						model={models.words(rowOf(name))}
						name={name}
						purpose={locale?.startsWith("de") ? purpose.de : purpose.en}
						sign={<Sign />}
						refused={refused}
						title={name === "ultimate" ? <Wordmark /> : name}
						tools={tools}
					/>
				);
			})}
		</ul>
	);
	return (
		<TitledPage Icon={GroupIcon} subtitle={t("agentsLine")} title={t("agents")}>
			<div className={styles.view}>
				<h2 className={styles.kind}>{t("talk")}</h2>
				{link === null ? null : <p className={styles.quiet}>{link}</p>}
				{list(family.filter(({ tools }) => tools === null))}
				<Specialists models={models} workspace={workspace} />
				<h2 className={styles.kind}>{t("helpers")}</h2>
				<p className={styles.quiet}>
					{t("helpersLine")} {link}
					{models.own ? ` ${t("familiesOwn")}` : null}
				</p>
				{list(family.filter(({ tools }) => tools !== null))}
				{own.state === "elsewhere" ? null : <Own inspect={inspect} own={own} words={models.words} />}
			</div>
		</TitledPage>
	);
}

const SPECIALISTS = ["specialists", "models"] as const;

/** The project's specialists, people talk to them too: each opens to its model, its tools and the way to its page. */
function Specialists({ workspace, models }: Pick<Props, "workspace"> & { readonly models: FamilyModels }) {
	const links = useLinks();
	const [, show] = usePageSlot(Shown, workspace);
	const list = useThings(workspace, { kind: SpecialistsKind });
	const row = list.kind === "ready" ? list.rows.at(-1) : undefined;
	const thing = row && idOf(SpecialistsKind, row);
	const hold = useThing(SpecialistsKind, workspace, thing, SPECIALISTS);
	const offered = useSessionModels(workspace, "new");
	const set = hold.kind === "ready" ? hold.held.can.choose : undefined;
	const { overlap, error } = useAction(set);
	if (thing === undefined || hold.kind !== "ready") return null;
	const href = links.href({ kind: "thing", workspace, thing });
	return (
		<>
			<ul className={styles.list}>
				{hold.held.data.specialists.map((each) => (
					<Specialist
						href={href}
						key={each.id}
						model={Object.hasOwn(hold.held.data.models, each.id) ? hold.held.data.models[each.id]! : null}
						models={models}
						of={each}
						offered={offered.kind === "ready" ? offered.rows : undefined}
						onOpen={() => show(each.id)}
						onSet={set && ((model) => void overlap((ctx) => set.setModel({ id: each.id, model }, ctx)))}
					/>
				))}
			</ul>
			<ErrorLine text={error} />
		</>
	);
}

type FamilyModels = ReturnType<typeof useFamilyModels>;
/** How many tools a row names; open, it lists all. */
const SHORT = 4;

/** A specialist: what it starts on and its tools; open, its model to change for who may, and the way to its page. */
function Specialist({
	of: { id, is, fault, gone },
	model,
	models,
	offered,
	onSet,
	href,
	onOpen,
}: {
	readonly of: SpecialistRow;
	/** Set for this project; `null`: its file's family says. */
	readonly model: ModelChoice | null;
	readonly models: FamilyModels;
	readonly offered: ComponentProps<typeof ModelPicker>["models"];
	/** None: read only. */
	readonly onSet: ((model: ModelChoice | null) => void) | undefined;
	readonly href: string;
	readonly onOpen: () => void;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const tools = [...(is?.files ?? []), ...(is?.tools ?? [])];
	const startsOn =
		model !== null ? models.chosen(model) : is?.family ? models.words(is.family) : t("specialistDefault");
	return (
		<li data-crew-specialist={id}>
			<Collapsible.Root onOpenChange={setOpen} open={open}>
				<Collapsible.Trigger className={styles.trigger}>
					<span aria-hidden="true" className={styles.sign}>
						<SpecialistSign sign={is?.sign} />
					</span>
					<span className={styles.words}>
						<span className={styles.name}>{is?.name ?? `${id}.md`}</span>
						<span className={styles.quiet}>{is?.description}</span>
						{fault === null && !gone ? null : <span className={styles.lacks}>{t("notUsed")}</span>}
					</span>
					<span className={styles.does}>
						{startsOn === undefined ? null : <span>{startsOn}</span>}
						<span>
							{tools.length <= SHORT
								? tools.join(", ")
								: t("toolsAndMore", tools.slice(0, SHORT - 1).join(", "), String(tools.length - SHORT + 1))}
						</span>
					</span>
				</Collapsible.Trigger>
				<Collapsible.Panel>
					{!open ? null : (
						<div className={styles.told} data-crew-told={id}>
							<h3 className={styles.name}>{t("specialistModel")}</h3>
							<p>{t("specialistModelNote")}</p>
							<RowList>
								<ModelPicker
									models={offered}
									value={model}
									variant="rows"
									{...(onSet && {
										onChange: (choice: ModelChoice) => onSet(choice),
										onNone: () => onSet(null),
									})}
								/>
							</RowList>
							<h3 className={styles.name}>{t("tools")}</h3>
							<dl className={styles.tools}>
								{tools.map((tool) => (
									<div key={tool}>
										<dt>{tool}</dt>
										<dd>{allowed(tool, t)}</dd>
									</div>
								))}
							</dl>
							<p>
								<a href={href} onClick={onOpen}>
									{t("specialistOpen")}
								</a>
							</p>
						</div>
					)}
				</Collapsible.Panel>
			</Collapsible.Root>
		</li>
	);
}

/** The helpers from the project's repository, and what is wrong with the files that are used for nothing. */
function Own({
	own: { state, agents, more },
	inspect,
	words,
}: {
	readonly own: OwnAgents;
	readonly inspect: Inspect;
	readonly words: ReturnType<typeof useFamilyModels>["words"];
}) {
	const { t, locale } = useMessages(messages);
	const line = {
		none: "ownNoRepository",
		failed: "ownFailed",
		read: agents.length === 0 ? "ownNone" : "ownLine",
	} as const;
	return (
		<section data-crew-own={state}>
			<h2 className={styles.kind}>{t("own")}</h2>
			{state === "elsewhere" ? null : <p className={styles.quiet}>{t(line[state])}</p>}
			<ul className={styles.list}>
				{agents.map(({ name, description, tools, family, adds, fault }) =>
					fault === null ? (
						<Line
							inspect={inspect}
							key={name}
							model={adds ? undefined : words(family)}
							name={name}
							purpose={description}
							sign={<HelperSign />}
							title={adds ? t("plusProject", name) : name}
							tools={tools}
						/>
					) : (
						<li className={styles.trigger} data-crew-fault={name} key={name}>
							<span aria-hidden="true" className={styles.sign}>
								<Alert />
							</span>
							<span className={styles.words}>
								<span className={styles.name}>{`${name}.md`}</span>
								<span className={styles.lacks}>{locale?.startsWith("de") ? fault.de : fault.en}</span>
							</span>
							<span className={styles.does}>{t("notUsed")}</span>
						</li>
					),
				)}
			</ul>
			{more === 0 ? null : <p className={styles.lacks}>{t("moreFiles", String(more))}</p>}
		</section>
	);
}

/** An agent that opens to its tools and its prompt; `lacks`: why there is none of it here. */
function Line({
	name,
	title,
	purpose,
	sign,
	tools,
	refused = [],
	inspect,
	lacks,
	model,
}: {
	readonly name: string;
	readonly title: ReactNode;
	readonly purpose: string;
	readonly sign: ReactNode;
	readonly tools: Agent["tools"];
	readonly refused?: Agent["refused"];
	readonly inspect: Inspect;
	readonly lacks?: string | undefined;
	/** What it starts on. */
	readonly model?: string | undefined;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const all = refused.length === 0 ? t("allTools") : t("allToolsBut", refused.join(", "));
	return (
		<li data-crew-agent={name}>
			<Collapsible.Root onOpenChange={setOpen} open={open}>
				<Collapsible.Trigger className={styles.trigger}>
					<span aria-hidden="true" className={styles.sign} data-agent={name}>
						{sign}
					</span>
					<span className={styles.words}>
						<span className={styles.name}>{title}</span>
						<span className={styles.quiet}>{purpose}</span>
						{lacks === undefined ? null : <span className={styles.lacks}>{lacks}</span>}
					</span>
					<span className={styles.does}>
						{model === undefined ? null : <span>{model}</span>}
						<span>{tools?.join(", ") ?? all}</span>
					</span>
				</Collapsible.Trigger>
				<Collapsible.Panel>
					{!open ? null : (
						<div className={styles.told} data-crew-told={name}>
							<Tools refused={refused} tools={tools} />
							<h3 className={styles.name}>{t("told")}</h3>
							{inspect === undefined ? <p>{t("toldNot")}</p> : <Told inspect={inspect} name={name} />}
						</div>
					)}
				</Collapsible.Panel>
			</Collapsible.Root>
		</li>
	);
}

const ALLOWS = { read: "toolRead", write: "toolWrite", edit: "toolEdit", bash: "toolBash" } as const;
const allowed = (tool: string, t: (key: (typeof ALLOWS)[keyof typeof ALLOWS]) => string) =>
	Object.hasOwn(ALLOWS, tool) ? t(ALLOWS[tool as keyof typeof ALLOWS]) : "";

/** What each of its tools allows, and where that ends. */
function Tools({ tools, refused }: Pick<Agent, "tools" | "refused">) {
	const { t } = useMessages(messages);
	return (
		<>
			<h3 className={styles.name}>{t("tools")}</h3>
			{tools === null ? <p>{t("toolsOfSession")}</p> : null}
			<dl className={styles.tools}>
				{(tools ?? refused).map((tool) => (
					<div key={tool}>
						<dt>{tool}</dt>
						<dd>{refused.includes(tool) ? t("toolRefused") : allowed(tool, t)}</dd>
					</div>
				))}
			</dl>
			{tools === null ? null : <p>{t("toolsMore")}</p>}
			{tools?.some((tool) => tool === "write" || tool === "edit") ? <p>{t("toolsUltimate")}</p> : null}
		</>
	);
}

function Told({ name, inspect }: { readonly name: string; readonly inspect: NonNullable<Inspect> }) {
	const { t } = useMessages(messages);
	const { overlap, error } = useAction(inspect);
	const [text, setText] = useState<string>();
	useEffect(() => {
		let shown = true;
		void overlap((ctx) => inspect.instructions({ name }, ctx)).then((answer) => {
			if (shown && answer.kind === "done") setText(answer.value);
		});
		return () => {
			shown = false;
		};
	}, [inspect, name, overlap]);
	if (error !== undefined) return <ErrorLine text={error} />;
	if (text === undefined) return <p>{t("loading")}</p>;
	return <Markdown text={text} />;
}
