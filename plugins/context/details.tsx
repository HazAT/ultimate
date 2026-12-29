// What a press on a figure opens: the context, the cost by model and tool, and for who may configure the agent what its
// prompt holds, part by part.
import { Collapsible } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	type Access,
	ChevronRightIcon,
	ErrorLine,
	Popover,
	useAction,
	useLinks,
	useMessages,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useState } from "react";
import { about } from "../shared/figures.ts";
import { Guard } from "../shared/guard.tsx";
import type { NameOf } from "../shared/model-names.ts";
import { type Part, type Prompt, type Skill, shownSections, tokensOf } from "../shared/prompt.ts";
import { PROJECT_SKILL, useNoSkills } from "../shared/skills-here.ts";
import styles from "./context.module.css";
import type { Measured, Now, Spent } from "./contract.ts";
import { SkillsWhy } from "./contract.web.ts";
import { cacheShare, costOf, percent, price, short, sum, whole } from "./figures.ts";
import { messages } from "./messages.ts";

type Shown = { readonly now: Pick<Now, "models" | "tools">; readonly nameOf: NameOf };
type DetailsProps = Shown & {
	readonly now: Now;
	readonly size: number | undefined;
	readonly session: SessionId;
	/** Only who may configure the agent sees its prompt. */
	readonly configure: Access<typeof Measured, "configure"> | undefined;
};

export function Details({ now, nameOf, size, session, configure }: DetailsProps) {
	const { t, locale } = useMessages(messages);
	const { size: used, model, last } = now;
	const cached = last === null ? undefined : cacheShare(last);
	const { onPlan } = costOf(now);
	const named = model === null ? undefined : nameOf(model.provider, model.model);
	const maybe = (words: string) => (used?.about ? t("about", words) : words);
	return (
		<>
			<Popover.Title className={styles.title}>{t("details")}</Popover.Title>
			<dl className={styles.facts}>
				<Fact label={t("model")}>
					{named === undefined
						? t("noModel")
						: [named.provider, named.model, model?.thinking].filter(Boolean).join(" · ")}
				</Fact>
				<Fact label={t("context")}>
					{used === null
						? t("contextUnknown")
						: size === undefined
							? maybe(whole(used.tokens, locale))
							: maybe(
									`${whole(used.tokens, locale)} / ${whole(size, locale)} (${percent(used.tokens / size, locale)})`,
								)}
				</Fact>
				{used === null || size === undefined ? null : (
					<Fact label={t("free")}>{maybe(whole(Math.max(0, size - used.tokens), locale))}</Fact>
				)}
				{last === null ? null : (
					<Fact label={t("last")}>
						<Counts spent={last} />
						{cached === undefined ? null : ` · ${t("cached", percent(cached, locale))}`}
					</Fact>
				)}
			</dl>
			<h3 className={styles.heading}>{t("cost")}</h3>
			<UsageLines nameOf={nameOf} now={now} />
			<p className={styles.note}>
				{t("own")}
				{onPlan ? ` ${t("planNote")} ${t("priceNote")}` : ""}
			</p>
			{configure === undefined ? null : <Breakdown configure={configure} session={session} used={used} />}
		</>
	);
}

export const Fact = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
	<div>
		<dt>{label}</dt>
		<dd>{children}</dd>
	</div>
);

export function Counts({ spent }: { readonly spent: Spent }) {
	const { locale } = useMessages(messages);
	const { input, output, cacheRead, cacheWrite } = spent;
	return (
		<>
			↑{short(input, locale)} ↓{short(output, locale)}
			{cacheRead > 0 ? ` R${short(cacheRead, locale)}` : ""}
			{cacheWrite > 0 ? ` W${short(cacheWrite, locale)}` : ""}
		</>
	);
}

/** What each model and tool used and cost; with more than one line, the total. */
export function UsageLines({ now, nameOf }: Shown) {
	const { t, locale } = useMessages(messages);
	const lines = [
		...now.models.map(({ provider, model, plan, spent }) => ({
			key: `${provider}/${model}`,
			name: nameOf(provider, model).model,
			plan,
			spent,
		})),
		...now.tools.map(({ name, spent }) => ({ key: `tool ${name}`, name: t("tool", name), plan: false, spent })),
	];
	const { plan, paid, onPlan } = costOf(now);
	if (lines.length === 0) return <p className={styles.note}>{t("nothing")}</p>;
	return (
		<div className={styles.usage} data-context-usage="">
			{lines.map((line) => (
				<div key={line.key}>
					<span>{line.name}</span>
					<span>
						<Counts spent={line.spent} />
					</span>
					<Cost cost={line.spent.cost} plan={line.plan} />
				</div>
			))}
			{lines.length < 2 ? null : (
				<div className={styles.total}>
					<span>{t("total")}</span>
					<span>
						<Counts spent={sum(lines.map(({ spent }) => spent))} />
					</span>
					<span>
						{paid > 0 || !onPlan ? price(paid, 4, locale) : null}
						{paid > 0 && onPlan ? " + " : null}
						{onPlan ? <Cost cost={plan} plan /> : null}
					</span>
				</div>
			)}
		</div>
	);
}

export function Cost({ cost, plan }: { readonly cost: number; readonly plan: boolean }) {
	const { t, locale } = useMessages(messages);
	return (
		<span>
			{price(cost, 4, locale)}
			{plan ? <span className={styles.quiet}> {t("plan")}</span> : null}
		</span>
	);
}

/** What the context holds, read as the details open. */
function Breakdown({
	configure,
	session,
	used,
}: {
	readonly configure: NonNullable<DetailsProps["configure"]>;
	readonly session: SessionId;
	readonly used: Now["size"];
}) {
	const { t, locale } = useMessages(messages);
	const { run, error } = useAction(configure);
	const [prompt, setPrompt] = useState<Prompt>();
	useEffect(() => {
		void run((ctx) => configure.prompt({}, ctx)).then((read) => {
			if (read.kind === "done") setPrompt(read.value);
		});
	}, [run, configure]);
	if (prompt === undefined)
		return error === undefined ? <p className={styles.note}>{t("reading")}</p> : <ErrorLine text={error} />;
	const { sections, skills, tools } = prompt;
	if (sections.length + tools.length === 0) return <p className={styles.note}>{t("noPrompt")}</p>;
	const rest = (used?.tokens ?? 0) - tokensOf(sections) - tokensOf(tools);
	return (
		<div data-context-prompt="">
			<Parts
				parts={shownSections(sections).map(({ part, label, where }) => ({
					...part,
					key: part.name,
					name: label,
					hint: where || part.hint,
				}))}
				title={t("prompt")}
			/>
			<Skills session={session} skills={skills} />
			<Parts parts={tools} title={t("tools")} />
			{rest > 0 ? (
				<h3 className={styles.heading}>
					{t("rest")}
					<span className={styles.sum}>{about(rest, locale)}</span>
				</h3>
			) : null}
			<p className={styles.note}>{t("estimate")}</p>
		</div>
	);
}

/** The skills listed to the agent, where each is from and which it read; with none, why. */
function Skills({ session, skills }: { readonly session: SessionId; readonly skills: readonly Skill[] }) {
	const { t, locale } = useMessages(messages);
	const none = useNoSkills(session);
	const links = useLinks();
	const Why = useRegistry(SkillsWhy);
	if (skills.length > 0)
		return (
			<Parts
				parts={skills.map((skill) => ({
					...skill,
					tag: [t(skill.home ? "home" : "project"), ...(skill.read === null ? [] : [t("read")])].join(" · "),
					text: [
						skill.hint,
						skill.path,
						...(skill.read === null ? [] : [t("readWhole", about(skill.read, locale))]),
					].join("\n\n"),
				}))}
				title={t("skills")}
			/>
		);
	const said = (why: string | undefined) => (
		<p className={styles.note}>
			{why ?? t(none?.why ?? "noneFound", PROJECT_SKILL)}
			{none === undefined ? null : (
				<>
					{" "}
					<a className={styles.link} href={links.href(none.setting)}>
						{t("skillsSetting")}
					</a>
				</>
			)}
		</p>
	);
	return (
		<section data-context-skills="">
			<h3 className={styles.heading}>
				{t("skills")} <span className={styles.quiet}>0</span>
			</h3>
			{Why === undefined ? (
				said(undefined)
			) : (
				<Guard fallback={said(undefined)} what="why no skill is listed">
					<Why session={session}>{said}</Why>
				</Guard>
			)}
		</section>
	);
}

function Parts({
	title,
	parts,
}: {
	readonly title: string;
	readonly parts: readonly (Part & { readonly key?: string; readonly tag?: string })[];
}) {
	const { locale } = useMessages(messages);
	if (parts.length === 0) return null;
	return (
		<section>
			<h3 className={styles.heading}>
				{title} <span className={styles.quiet}>{parts.length}</span>
				<span className={styles.sum}>{about(tokensOf(parts), locale)}</span>
			</h3>
			{parts.map((part) => (
				<Collapsible.Root key={part.key ?? part.name}>
					<Collapsible.Trigger className={styles.part}>
						<ChevronRightIcon />
						<span className={styles.name}>{part.name}</span>
						{part.tag === undefined ? null : <span className={styles.tag}>{part.tag}</span>}
						<span className={styles.hint}>{part.hint}</span>
						<span>{about(part.tokens, locale)}</span>
					</Collapsible.Trigger>
					<Collapsible.Panel>
						<pre className={styles.text}>{part.text}</pre>
					</Collapsible.Panel>
				</Collapsible.Root>
			))}
		</section>
	);
}
