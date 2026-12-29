// The figures in the row under the message box: what the chat used and cost, and the bar
// that says how full its context is. Pi Roam's own figures are hidden while these are there (`context.module.css`).
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useHeld, useMessages, useRegistry } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { Guard } from "../shared/guard.tsx";
import { type NameOf, useOffered } from "../shared/model-names.ts";
import styles from "./context.module.css";
import { Measured, type Now } from "./contract.ts";
import { ContextHint, type Hint } from "./contract.web.ts";
import { Details, UsageLines } from "./details.tsx";
import { Figure } from "./figure.tsx";
import { cacheShare, costOf, percent, price, short, sum, whole } from "./figures.ts";
import { messages } from "./messages.ts";

const NOW = ["now"] as const;

export function ContextRow({ where: { session, conversation } }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : (
		<InChat conversation={conversation} key={`${session}/${conversation}`} session={session} />
	);
}

function InChat({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const hold = useHeld(Measured, { session, conversation }, NOW);
	const Hinted = useRegistry(ContextHint);
	const { nameOf, windowOf } = useOffered(session);
	const now = hold.kind === "ready" ? hold.held.data.now : undefined;
	// Until our numbers are here, and without them, Pi Roam's figures stand here.
	if (hold.kind !== "ready" || !now) return null;
	const size = now.model === null ? undefined : windowOf(now.model.provider, now.model.model);
	const details = (
		<Details configure={hold.held.can.configure} nameOf={nameOf} now={now} session={session} size={size} />
	);
	const bar = (hint: Hint | undefined) => <Bar details={details} hint={hint} now={now} size={size} />;
	return (
		<span className={styles.row} data-context-row="">
			<Usage details={details} nameOf={nameOf} now={now} />
			{Hinted === undefined ? (
				bar(undefined)
			) : (
				<Guard fallback={bar(undefined)} what="the hint on the context's bar">
					<Hinted conversation={conversation} session={session}>
						{bar}
					</Hinted>
				</Guard>
			)}
		</span>
	);
}

function Usage({ now, nameOf, details }: { readonly now: Now; readonly nameOf: NameOf; readonly details: ReactNode }) {
	const { t, locale } = useMessages(messages);
	const all = sum([...now.models, ...now.tools].map(({ spent }) => spent));
	const { plan, paid, onPlan } = costOf(now);
	const share = now.last === null ? undefined : cacheShare(now.last);
	const counts = [
		all.input > 0 && `↑${short(all.input, locale)}`,
		all.output > 0 && `↓${short(all.output, locale)}`,
		all.cacheRead > 0 && `R${short(all.cacheRead, locale)}`,
		all.cacheWrite > 0 && `W${short(all.cacheWrite, locale)}`,
		all.cacheRead + all.cacheWrite > 0 && share !== undefined && `CH${percent(share, locale)}`,
	].filter((count) => count !== false);
	const line = useUnused(counts.join(" "));
	if (counts.length === 0) return null;
	return (
		<Figure details={details} kind="usage" name={t("usageName")} tip={<UsageLines nameOf={nameOf} now={now} />}>
			<span className={styles.counts} data-context-counts="" ref={line}>
				{counts.map((count) => (
					<span key={count}>{count}</span>
				))}
			</span>
			{paid > 0 ? <span className={styles.cost}>{price(paid, 3, locale)}</span> : null}
			{paid > 0 && onPlan ? <span>+</span> : null}
			{onPlan ? (
				<span className={styles.cost}>
					{price(plan, 3, locale)} <span className={styles.quiet}>{t("plan")}</span>
				</span>
			) : null}
		</Figure>
	);
}

/**
 * Tells the row under the message box how much of the counts' line stays empty because the next count doesn't fit
 * (`--context-unused`): CSS can't, and what stands before the figures moves up by it. It moves nothing the line's width rests on.
 */
function useUnused(shown: string) {
	const line = useRef<HTMLSpanElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: other counts can fill the same line differently.
	useLayoutEffect(() => {
		const counts = line.current;
		const footer = counts?.closest<HTMLElement>("[data-composer-footer]");
		if (!counts || !footer) return;
		const measure = () => {
			const { left, right, bottom } = counts.getBoundingClientRect();
			const first = counts.firstElementChild?.getBoundingClientRect();
			const start = first !== undefined && first.top < bottom - 1 ? first.left : right;
			footer.style.setProperty("--context-unused", `${start - left}px`);
		};
		measure();
		const sized = new ResizeObserver(measure);
		sized.observe(counts);
		return () => {
			sized.disconnect();
			footer.style.removeProperty("--context-unused");
		};
	}, [shown]);
	return line;
}

function Bar({
	now,
	size,
	details,
	hint,
}: {
	readonly now: Now;
	readonly size: number | undefined;
	readonly details: ReactNode;
	readonly hint: Hint | undefined;
}) {
	const { t, locale } = useMessages(messages);
	const used = now.size;
	const share = used === null || size === undefined ? undefined : used.tokens / size;
	const words = useContextWords(now, size);
	const said = hint === undefined ? words : `${hint.name}: ${words}`;
	// No model is chosen, and nothing was said.
	if (size === undefined && !used?.tokens) return null;
	return (
		<Figure
			details={details}
			hint={hint}
			kind="context"
			level={share === undefined || share <= 0.7 ? undefined : share > 0.9 ? "error" : "warning"}
			name={`${t("contextName")}: ${words}${hint === undefined ? "" : `. ${hint.name}`}`}
			tip={said}
		>
			<span aria-hidden="true" className={styles.track}>
				<span className={styles.fill} style={{ inlineSize: `${Math.min(1, share ?? 0) * 100}%` }} />
			</span>
			<span>
				{size === undefined
					? used === null
						? "?"
						: short(used.tokens, locale)
					: `${share === undefined ? "?" : `${used?.about ? "~" : ""}${percent(share, locale)}`}/${short(size, locale)}`}
			</span>
		</Figure>
	);
}

function useContextWords({ size: used }: Now, size: number | undefined): string {
	const { t, locale } = useMessages(messages);
	if (used === null) return t("contextUnknown");
	const tokens = whole(used.tokens, locale);
	if (size === undefined) return t("noWindow", tokens);
	return t(used.about ? "contextAbout" : "contextOf", tokens, whole(size, locale));
}
