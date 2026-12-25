// While the context is getting full, the bar that says how full it is stands out (`../context`). What it opens begins with
// what that means and the ways on.
import { Button } from "@earendil-works/elanor-react";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type Held, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect } from "react";
import type { HintProps } from "../context/contract.web.ts";
import { Nudge } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./nudge.module.css";

const SHOWN = ["shown"] as const;

/** Only in the main chat: a thread and a subagent have a context of their own. */
export function Nudged({ session, conversation, children }: HintProps) {
	const { t } = useMessages(messages);
	const main = useMainConversation(session);
	const here = main.kind === "ready" && main.main === conversation;
	const hold = useHeld(Nudge, here ? { session } : undefined, SHOWN);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const shown = held?.data.shown ?? null;
	const { overlap } = useAction(held);
	const waits = shown !== null;
	useEffect(() => {
		if (held === undefined || !waits) return;
		return onTyping(() => void overlap((ctx) => held.plain.typing({}, ctx)));
	}, [held, overlap, waits]);
	return children(
		held === undefined || shown === null
			? undefined
			: { name: t("nudge"), card: (close) => <Card close={close} held={held} shown={shown} /> },
	);
}

type CardProps = {
	readonly held: Held<typeof Nudge, typeof SHOWN>;
	readonly shown: NonNullable<CardProps["held"]["data"]["shown"]>;
	readonly close: () => void;
};

function Card({ held, shown, close }: CardProps) {
	const { t, locale } = useMessages(messages);
	const action = useAction(held);
	const { automation, tokens, window, compactsAt, bySelfAt } = shown;
	const press = async (button: "improve" | "compact" | "later") => {
		const { kind } = await action.run((ctx) => held.plain.press({ automation, button }, ctx));
		if (kind === "done") close();
	};
	return (
		<section aria-label={t("nudge")} className={styles.card} data-automations-nudge={automation}>
			<p className={styles.title}>{t("nudgeTitle", tokens ?? 0, window)}</p>
			<p className={styles.words}>
				{t("nudgeText")} {compactsAt === null ? t("nudgeNever") : t("nudgeBySelf", compactsAt)}
				{bySelfAt === null ? null : ` ${t("bySelfAt", timeOf(bySelfAt, locale))}`}
			</p>
			<div className={styles.actions}>
				<Button data-automations-press="improve" disabled={action.pending} onClick={() => void press("improve")}>
					{t("improve")}
				</Button>
				{(["compact", "later"] as const).map((button) => (
					<Button
						className={button === "later" ? styles.later : undefined}
						data-automations-press={button}
						disabled={action.pending}
						hierarchy="tertiary"
						key={button}
						onClick={() => void press(button)}
					>
						{t(button)}
					</Button>
				))}
			</div>
			<ErrorLine text={action.error} />
		</section>
	);
}

const timeOf = (at: EpochMs, locale: string | undefined) =>
	new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);

/** How often typing is told, in ms. */
const TOLD_EVERY = 20_000;

/** Calls `tell` now and then while the reader types in a message box, until what it returns is called. */
function onTyping(tell: () => void): () => void {
	let told = 0;
	const typed = ({ target }: Event) => {
		if (!(target instanceof Element) || target.closest("[data-composer]") === null) return;
		if (Date.now() - told < TOLD_EVERY) return;
		told = Date.now();
		tell();
	};
	document.addEventListener("input", typed);
	return () => document.removeEventListener("input", typed);
}
