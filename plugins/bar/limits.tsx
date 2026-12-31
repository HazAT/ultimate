// How much of each subscription's limits is used, every plan in one place. In the bar a plan has its sign and the limit that
// is nearest its end; alone it has the room to name it, with the week's always beside it. A press shows all of them.
import { idOf, type KindName, PI_WORKSPACE, type Static, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useComponent, useHeld, useMessages, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { ClaudeModels } from "../claude-code/contract.ts";
import { useNow } from "../shared/now.ts";
import styles from "./bar.module.css";
import { type Check, type Limit, Plans } from "./contract.ts";
import type { BarItemProps } from "./contract.web.ts";
import { Item } from "./item.tsx";
import { messages } from "./messages.ts";
import { paceOf } from "./pace.ts";

const USAGE = ["usage", "cli"] as const;
const PLANS = ["plans"] as const;
const INFO = ["info"] as const;
const WEEK = "seven_day";
const MINUTE = 60_000;
/** An older reading is dimmed. */
const STALE = 6 * 60 * MINUTE;

/** What is shown of a plan, wherever its figures come from. */
type Plan = {
	readonly id: string;
	/** Of its provider, for the sign. */
	readonly kind: KindName;
	/** The provider's own name, which a person may have given it. */
	readonly name: string;
	readonly plan: string;
	readonly at: number;
	readonly check: Static<typeof Check>;
	readonly limits: readonly Limit[];
};

/** Claude Code's answers carry its figures, and its plugin keeps them. */
function useClaude(place: WorkspaceId): readonly Plan[] {
	const list = useThings(place, { kind: ClaudeModels });
	// All of them share the one command and its login, so each tells the same.
	const row = list.kind === "ready" ? list.rows.find((each) => each.available && !each.hidden) : undefined;
	const known = row !== undefined && place !== PI_WORKSPACE;
	const hold = useThing(ClaudeModels, place, known ? idOf(ClaudeModels, row) : undefined, USAGE);
	if (row === undefined || hold.kind !== "ready") return [];
	const { usage, cli } = hold.held.data;
	const { at, windows: limits } = usage;
	return [{ id: row.thing, kind: ClaudeModels.name, name: row.name, plan: cli.plan, at, check: "told", limits }];
}

/** Those whose service the server asks (`plans.ts`). */
function useAsked(place: WorkspaceId): readonly Plan[] {
	const hold = useHeld(Plans, { workspace: place }, PLANS);
	if (hold.kind !== "ready") return [];
	return hold.held.data.plans.map(({ thing, ...plan }) => ({ id: thing, ...plan }));
}

/** Signed in with ChatGPT: OpenAI tells nobody how much of the plan is used (`sources.ts`). */
const OPENAI = "pi.providers.openai";
const USAGE_PAGE = "https://chatgpt.com/settings/usage";

const NAMES: Readonly<Record<string, string>> = {
	[ClaudeModels.name]: "Claude Code",
	"pi.providers.openai-codex": "OpenAI Codex",
	[OPENAI]: "ChatGPT",
	"pi.providers.google-ai-ultra": "Google AI Ultra",
};
const ORDER = Object.keys(NAMES);

export function Limits({ project }: BarItemProps) {
	const { t, locale } = useMessages(messages);
	const now = useNow();
	const Mark = useComponent(ProviderMark);
	const pi = useWorkspace(project === undefined ? PI_WORKSPACE : undefined, INFO);
	const place = project ?? (pi.kind === "ready" ? pi.held.data.info.workspace : PI_WORKSPACE);
	const known = [...useClaude(place), ...useAsked(place)].filter(
		({ limits, check }) => limits.length > 0 || check === "closed",
	);
	const plans = known
		.toSorted((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.name < b.name ? -1 : 1))
		.map((plan) => {
			const limits = plan.limits
				.map((limit) => ({ ...limit, ...standing(limit, now) }))
				.toSorted((a, b) => rank(a) - rank(b) || b.share - a.share);
			const [nearest] = limits.toSorted((a, b) => b.share - a.share);
			// Two sign-ins to one service are told apart by the names people gave them.
			const twice = known.filter(({ kind }) => kind === plan.kind).length > 1;
			return { ...plan, limits, nearest, title: twice ? plan.name : (NAMES[plan.kind] ?? plan.name) };
		});
	if (plans.length === 0) return null;
	const told = plans.flatMap(({ nearest, ...plan }) => (nearest === undefined ? [] : [{ ...plan, nearest }]));
	const [only, more] = told;
	const week = only?.limits.find(({ name }) => name === WEEK);
	const shown =
		only !== undefined && more === undefined
			? only.limits
					.filter((each) => each === week || (each === only.nearest && each.share > (week?.share ?? -1)))
					.map((limit, at) => ({ ...only, limit, sign: at === 0, named: true }))
			: told.map((plan) => ({ ...plan, limit: plan.nearest, sign: true, named: false }));
	const sign = (kind: KindName) => (Mark === undefined ? null : <Mark kind={kind} size="12px" />);
	return (
		<Item
			detail={
				<div className={styles.plans}>
					{plans.map((plan) => (
						<div className={styles.limits} data-plan={plan.kind} key={plan.id}>
							<div className={styles.plan}>
								<span className={styles.whose}>
									{sign(plan.kind)}
									{plan.title}
								</span>
								<span>{plan.plan}</span>
								<span>{plan.limits.length === 0 ? null : ago(now - plan.at, locale)}</span>
							</div>
							{plan.limits.map((each) => (
								<div data-limit={each.name} data-tone={each.tone} key={each.name}>
									<div className={styles.limit}>
										<span>{t("limit", each.name)}</span>
										<Said limit={each} />
									</div>
									<Gauge share={each.share} />
									{each.tone === "reset" || each.resetsAt === 0 ? null : (
										<div>{t("resetsIn", each.resetsAt, each.resetsAt - now)}</div>
									)}
									<Pace at={plan.at} limit={each} now={now} />
								</div>
							))}
							{plan.check === "told" ? null : plan.kind === OPENAI ? (
								<div>
									{t("untold")}{" "}
									<a href={USAGE_PAGE} rel="noreferrer" target="_blank">
										{t("usagePage")}
									</a>
								</div>
							) : (
								<div>{t(plan.check === "closed" ? "closed" : "notRenewed")}</div>
							)}
						</div>
					))}
					{told.length === 0 ? null : <p className={styles.note}>{t("limitsNote")}</p>}
				</div>
			}
			name={t("limitsName")}
		>
			{/* A plan without figures says so; a press tells why. */}
			{plans
				.filter(({ nearest }) => nearest === undefined)
				.map(({ id, kind, title }) => (
					<span className={styles.chip} key={id} title={`${title}: ${t("limitsUnknown")}`}>
						{sign(kind)}
						{t("limitsUnknown")}
					</span>
				))}
			{shown.map(({ id, kind, title, at, limit, sign: signed, named }) => (
				<span
					className={styles.chip}
					data-stale={now - at > STALE || undefined}
					data-tone={limit.tone}
					key={`${id} ${limit.name}`}
					title={`${title}: ${t("limit", limit.name)}`}
				>
					{signed ? sign(kind) : null}
					{named ? t("limit", limit.name) : null}
					<Gauge share={limit.share} />
					<Said limit={limit} />
				</span>
			))}
		</Item>
	);
}

type Standing = {
	readonly tone: "reset" | "normal" | "warning" | "error";
	readonly share: number;
	readonly full: boolean;
};

/** How `limit` stands at `now`. Once it started over nobody knows, until the next answer. */
function standing({ used, reached, resetsAt }: Limit, now: number): Standing {
	if (resetsAt !== 0 && resetsAt <= now) return { tone: "reset", share: 0, full: false };
	if (reached) return { tone: "error", share: 1, full: true };
	// Never "100%" of a limit that isn't reached.
	const share = Math.min(0.99, Math.round(used * 100) / 100);
	return { tone: share >= 0.95 ? "error" : share >= 0.8 ? "warning" : "normal", share, full: false };
}

const rank = ({ name }: Limit) => (name === WEEK ? 0 : name.startsWith(WEEK) ? 1 : 2);

function Said({ limit: { tone, share, full } }: { readonly limit: Standing }) {
	const { t } = useMessages(messages);
	return (
		<span className={styles.said}>
			{tone === "reset" ? t("hasReset") : full ? t("reached") : t("percent", share)}
		</span>
	);
}

/** Whether it lasts until its reset at this pace; nothing when that can't be told. */
function Pace({ limit, at, now }: { readonly limit: Limit & Standing; readonly at: number; readonly now: number }) {
	const { t } = useMessages(messages);
	const pace = limit.tone === "reset" || limit.full || now - at > STALE ? undefined : paceOf(limit, at, now);
	if (pace === undefined) return null;
	return (
		<div data-pace={pace === "lasts" ? "lasts" : "runs-out"}>
			{pace === "lasts" ? t("lasts") : t("runsOut", pace, now)}
		</div>
	);
}

function Gauge({ share }: { readonly share: number }) {
	return (
		<span aria-hidden="true" className={styles.gauge}>
			<span style={{ inlineSize: `${share * 100}%` }} />
		</span>
	);
}

/** "3 minutes ago". */
export function ago(ms: number, locale: string | undefined): string {
	const minutes = Math.max(0, Math.floor(ms / MINUTE));
	const [count, unit] =
		minutes < 60
			? [minutes, "minute" as const]
			: minutes < 1440
				? [Math.floor(minutes / 60), "hour" as const]
				: [Math.floor(minutes / 1440), "day" as const];
	return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-count, unit);
}
