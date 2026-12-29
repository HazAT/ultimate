// Where an agent answered otherwise than before: another model or thinking level, or a request its provider's cache missed. A
// divider before the run it happened in, as the Ultimate app had for switches; and above the message box what the next answer will use.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { AboveComposer } from "../shared/above-composer.tsx";
import { lucide } from "../shared/icons.tsx";
import { type NameOf, useOffered } from "../shared/model-names.ts";
import styles from "./changes.module.css";
import { type Change, Measured, type Now, type RunChanges } from "./contract.ts";
import { dollars, type Locale, modelOf, short } from "./figures.ts";
import { messages } from "./messages.ts";

const Cpu = lucide(
	"M9 2v2m6-2v2M9 20v2m6-2v2M2 9h2m-2 6h2m16-6h2m-2 6h2M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2m3 5h6v6H9z",
);
const Brain = lucide(
	"M12 18V5m3 8a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4m8.6-6.5a3 3 0 0 0 .4-1.5 3 3 0 1 0-6 0 3 3 0 1 0-6 0 3 3 0 0 0 .4 1.5M18 18a4 4 0 0 0 2-7.46 4 4 0 0 0-2.48-6.04M6 18a4 4 0 0 1-2-7.46 4 4 0 0 1 2.48-6.04M18 18a4 4 0 0 1-6 0 4 4 0 0 1-6 0",
);
const Snow = lucide("M2 12h20M12 2v20m-8-6 4-4-4-4m16 0-4 4 4 4M8 4l4 4 4-4m0 16-4-4-4 4");

const NOW = ["now"] as const;

/** How long a provider's cache keeps a prompt: an hour for Claude Code, five minutes for the others. */
const cacheLife = (type: string | undefined) => (type === "claude-code" ? 60 : 5) * 60_000;

type Place = { readonly session: SessionId; readonly conversation: ConversationKey };

/** Before the run after entry `after` (`RunHead`): what its answers did otherwise. Nothing where they didn't. */
export function RunChanged({ session, conversation, after }: Place & { readonly after: number | undefined }) {
	const hold = useHeld(Measured, { session, conversation }, NOW);
	const { nameOf } = useOffered(session);
	const { t, locale } = useWords();
	const held = hold.kind === "ready" ? hold.held : undefined;
	const read = held?.can.read;
	const now = held?.data.now ?? undefined;
	const { overlap } = useAction(held);
	const [found, setFound] = useState<RunChanges>();
	// Asked again as the chat goes on, until a message ends the run: its next step may change something.
	const asks = found?.ended === true ? undefined : now;
	useEffect(() => {
		if (read === undefined || asks === undefined || after === undefined) return;
		let wanted = true;
		void overlap((ctx) => read.run({ after }, ctx)).then((answered) => {
			if (wanted && answered.kind === "done") setFound(answered.value);
		});
		return () => {
			wanted = false;
		};
	}, [read, asks, overlap, after]);
	if (found === undefined || now === undefined || found.changes.length === 0) return null;
	return (
		<div className={styles.changes}>
			{found.changes.map((change) => {
				const words = wordsOf(change, now.logins, nameOf, t, locale);
				const Sign = change.model !== null ? Cpu : change.thinking !== null ? Brain : Snow;
				return (
					<div
						className={styles.divider}
						data-ultimate-change={change.miss === null ? "switch" : "miss"}
						key={change.step}
						title={[
							change.model !== null || change.thinking !== null ? t("switchName") : "",
							change.miss === null ? "" : t("missName"),
						]
							.filter(Boolean)
							.join(" ")}
					>
						<span className={styles.sign}>
							<Sign />
						</span>
						<span className={styles.words}>{words.join(" · ")}</span>
					</div>
				);
			})}
		</div>
	);
}

const useWords = () => useMessages(messages);
type Words = ReturnType<typeof useWords>["t"];

function wordsOf(
	{ step, key, model, thinking, miss }: Change,
	logins: Now["logins"],
	nameOf: NameOf,
	t: Words,
	locale: Locale,
) {
	const name = (key: string) => {
		const { provider, model } = modelOf(key, logins);
		return nameOf(provider, model).model;
	};
	const to = model ?? thinking;
	const said = [
		step > 1 ? t("fromStep", step) : "",
		model === null ? "" : `${name(model.from)} → ${name(model.to)}`,
		thinking === null ? "" : t("thinking", thinking.from, thinking.to),
	];
	if (miss !== null) {
		const { provider, plan } = modelOf(key, logins);
		const type = logins.find((login) => login.thing === provider)?.type;
		said.push(t("missed", short(miss.tokens, locale)));
		if (!plan && miss.cost >= 0.01) said.push(`+${dollars(miss.cost, 2, locale)}`);
		// A switch stands beside it, and says why.
		if (to === null)
			said.push(
				miss.idle >= cacheLife(type)
					? t("idle", Math.round(miss.idle / 60_000))
					: miss.prompt
						? t("promptChanged")
						: t("unknown"),
			);
	}
	return said.filter(Boolean);
}

/** Above the message box, while the model or thinking level set differs from what the newest answer used. */
function NextAnswer({ session, conversation }: Place) {
	const hold = useHeld(Measured, { session, conversation }, NOW);
	const { nameOf } = useOffered(session);
	const { t } = useWords();
	const now = hold.kind === "ready" ? (hold.held.data.now ?? undefined) : undefined;
	if (now?.model == null || now.answered === null) return null;
	const set = now.model;
	const before = modelOf(now.answered.key, now.logins);
	const model = before.provider !== set.provider || before.model !== set.model;
	const thinking = now.answered.thinking !== "" && set.thinking !== "" && now.answered.thinking !== set.thinking;
	if (!model && !thinking) return null;
	const words = [
		t("next"),
		model && `${nameOf(before.provider, before.model).model} → ${nameOf(set.provider, set.model).model}`,
		thinking && t("thinking", now.answered.thinking, set.thinking),
	].filter(Boolean);
	return (
		<div className={styles.next} data-ultimate-change="next" title={t("nextName")}>
			<span className={styles.sign}>{model ? <Cpu /> : <Brain />}</span>
			<span className={styles.words}>{words.join(" · ")}</span>
		</div>
	);
}

export const NextBelow = ({ where: { session, conversation } }: ComposerButtonProps) =>
	session === undefined || conversation === undefined ? null : (
		<AboveComposer>
			<NextAnswer conversation={conversation} session={session} />
		</AboveComposer>
	);
