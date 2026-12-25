// The microphone beside Send: tap, speak, tap. Before the first take on a device it says where the audio goes, and again
// once that changes. The text goes in at the cursor; nothing is sent.
import { Button, IconButton, Text, Tooltip } from "@earendil-works/elanor-react";
import { reportError, str } from "@earendil-works/pi-roam/v1";
import {
	CloseIcon,
	Popover,
	plugin,
	StopCircleIcon,
	slotOf,
	useAction,
	useHeld,
	useHost,
	useMe,
	useMessages,
	useMessageText,
	useNarrowViewport,
	usePageSlot,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { MicIcon } from "../shared/icons.tsx";
import { phonePanel, usePhonePlace } from "../shared/phone-panel.ts";
import { type AudioType, Speech, type Way } from "./contract.ts";
import styles from "./dictate.module.css";
import { messages } from "./messages.ts";
import { dictationPlugin } from "./plugin.ts";
import { canListen, listen, record, type Take, TakeFailed } from "./take.ts";

/** The one way last agreed to on this device, and by whom: read at each press, so every tab knows. Another one replaces it. */
const TOLD = dictationPlugin.id("told");

/** What was said into a message box that went before it was written down, by its conversation. */
const Heard = plugin(dictationPlugin.name).pageSlot("heard", {
	initial: "",
	stored: { version: 1, schema: str(), evict: "last" },
});

/** Tells the other tabs whose waiting words were put into a box: each has read them into its own page. */
const TAKEN = dictationPlugin.id("taken");

type Stage = { readonly kind: "idle" | "starting" | "writing" } | { readonly kind: "taking"; readonly since: number };
type Card =
	| { readonly kind: "tell"; readonly way: Way }
	/** `audio`: what was recorded and is not written down yet. */
	| { readonly kind: "failed"; readonly error: string; readonly audio?: Blob };

/** One per message box: a take ends with the box it was started in, so its words never land in another. */
export function Dictate(props: ComposerButtonProps) {
	const { workspace, conversation } = props.where;
	return <Dictation key={`${workspace}/${conversation ?? ""}`} {...props} />;
}

const NOTHING = [] as const;

function Dictation({ where, insert, focus }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const hold = useHeld(Speech, { workspace: where.workspace }, NOTHING);
	const speech = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(speech);
	const me = useMe();
	const told = (way: Way) => `${me?.kind === "person" ? me.person : ""} ${way}`;
	const [stage, setStage] = useState<Stage>({ kind: "idle" });
	const [card, setCard] = useState<Card>();
	const popup = usePopup();
	const narrow = useNarrowViewport();
	const phonePlace = usePhonePlace();
	const anchor = useRef<HTMLSpanElement>(null);
	/** On a phone the card stands over the message box, not on it. */
	const above = () => (narrow ? anchor.current?.closest("[data-composer-field]") : null) ?? anchor.current;
	/** Ends the take under way and writes it down, or drops it. */
	const taking = useRef<{ readonly finish: () => void; readonly cancel: () => void }>(undefined);
	const here = useRef(false);
	const box = `${where.workspace}/${where.conversation ?? ""}`;
	const host = useHost();
	const heard = slotOf(host, Heard, box);
	const [words] = usePageSlot(Heard, box);
	const drop = useCallback(() => {
		taking.current?.cancel();
		taking.current = undefined;
		setStage({ kind: "idle" });
	}, []);
	// Without the right to write any more, the button is gone, and so is the take.
	const may = speech !== undefined;
	useEffect(() => {
		here.current = may;
		window.addEventListener("pagehide", drop);
		return () => {
			window.removeEventListener("pagehide", drop);
			here.current = false;
			// The box went while somebody spoke (another session, the page drawn anew): what they said waits for it.
			if (may) taking.current?.finish();
			else drop();
		};
	}, [may, drop]);
	const tabs = useRef<BroadcastChannel>(undefined);
	useEffect(() => {
		const channel = new BroadcastChannel(TAKEN);
		channel.onmessage = ({ data }: MessageEvent<string>) => slotOf(host, Heard, data).remove();
		tabs.current = channel;
		return () => channel.close();
	}, [host]);
	const waits = may && words !== "";
	const place = useEffectEvent(() => {
		// Another box of this chat may have taken them; one in another tab leaves them to the tab in front.
		const said = heard.read();
		if (said === "" || document.hidden) return;
		heard.remove();
		tabs.current?.postMessage(box);
		insert(said);
	});
	useEffect(() => {
		if (!waits) return;
		place();
		document.addEventListener("visibilitychange", place);
		return () => document.removeEventListener("visibilitychange", place);
	}, [waits]);
	if (speech === undefined) return null;

	const show = (next: Card) => {
		setCard(next);
		popup.onOpenChange(true);
	};
	const fail = (error: string, audio?: Blob) => {
		setStage({ kind: "idle" });
		if (!here.current) return;
		show(audio === undefined ? { kind: "failed", error } : { kind: "failed", error, audio });
	};
	const put = (words: string) => {
		if (!here.current) {
			setStage({ kind: "idle" });
			return heard.set((before) => [before, words].filter((each) => each !== "").join(" "));
		}
		if (words === "") return fail(t("nothing"));
		setStage({ kind: "idle" });
		insert(words);
		// On a phone that would raise the keyboard over what was just written.
		if (!narrow) focus();
	};
	const forget = () => {
		popup.onOpenChange(false);
		setCard(undefined);
	};
	const write = async (audio: Blob) => {
		forget();
		setStage({ kind: "writing" });
		const bytes = new Uint8Array(await audio.arrayBuffer());
		if (bytes.length === 0) return put("");
		const type = audio.type as AudioType;
		const answer = await overlap((ctx) => speech.plain.transcribe({ audio: bytes, type }, ctx));
		if (answer.kind === "done") put(answer.value.text);
		else fail(answer.error, audio);
	};
	/** Starts a take with `begin`; `then` gets what it took. */
	const take = async <T,>(begin: (over: () => void) => Promise<Take<T>>, then: (taken: T) => unknown) => {
		popup.onOpenChange(false);
		setStage({ kind: "starting" });
		const failed = (error: unknown) => {
			if (!(error instanceof TakeFailed)) reportError("dictation: a take failed", error);
			fail(error instanceof TakeFailed ? text(error.said) : t("noRecording"));
		};
		try {
			const started = await begin(() => taking.current?.finish());
			if (!here.current) return started.cancel();
			taking.current = {
				cancel: started.cancel,
				finish: () => {
					taking.current = undefined;
					setStage({ kind: "writing" });
					void started.stop().then(then).catch(failed);
				},
			};
			setStage({ kind: "taking", since: Date.now() });
		} catch (error) {
			failed(error);
		}
	};
	const start = (way: Way) => (way === "openai" ? take(record, write) : take(listen, put));
	const press = async () => {
		if (taking.current !== undefined) return taking.current.finish();
		if (stage.kind !== "idle") return;
		// A recording that isn't written down yet comes first.
		if (card?.kind === "failed" && card.audio !== undefined) return popup.onOpenChange(true);
		if (!window.isSecureContext) return fail(t("notSecure"));
		setStage({ kind: "starting" });
		const answer = await overlap((ctx) => speech.plain.way({}, ctx));
		if (!here.current) return;
		if (answer.kind === "failed") return fail(answer.error);
		if (answer.value === "browser" && !canListen()) return fail(t("noWay"));
		if (localStorage.getItem(TOLD) === told(answer.value)) return start(answer.value);
		setStage({ kind: "idle" });
		show({ kind: "tell", way: answer.value });
	};
	const agree = (way: Way) => {
		if (stage.kind !== "idle") return;
		localStorage.setItem(TOLD, told(way));
		void start(way);
	};
	const label = t(stage.kind === "taking" ? "stop" : stage.kind === "writing" ? "writing" : "dictate");
	return (
		<span className={styles.place} ref={anchor}>
			{stage.kind === "taking" ? (
				<IconButton
					aria-label={t("drop")}
					data-dictation-drop=""
					density="default"
					hierarchy="tertiary"
					onClick={drop}
				>
					<CloseIcon />
				</IconButton>
			) : null}
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						stage.kind === "taking" ? (
							<Button
								aria-label={label}
								data-dictation="taking"
								hierarchy="tertiary"
								iconStart={<StopCircleIcon />}
								onClick={() => void press()}
								semantic="negative"
							>
								<Elapsed since={stage.since} />
							</Button>
						) : (
							<IconButton
								aria-busy={stage.kind !== "idle"}
								aria-label={label}
								className={stage.kind === "writing" ? styles.writing : undefined}
								data-dictation={stage.kind}
								density="default"
								hierarchy="tertiary"
								onClick={() => void press()}
							>
								<MicIcon />
							</IconButton>
						)
					}
				/>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup>{label}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
			<Popover.Root popup={popup}>
				<Popover.Portal>
					<Popover.Positioner align="end" anchor={above} side="top" sideOffset={8} {...phonePlace}>
						<Popover.Popup
							className={`${styles.card} ${phonePanel}`}
							data-dictation-card={card?.kind}
							finalFocus={false}
							initialFocus={false}
						>
							{card?.kind === "tell" ? (
								<>
									<Popover.Title>{t("title")}</Popover.Title>
									<Text>{t(card.way === "openai" ? "toOpenai" : "toBrowser")}</Text>
									<Text>{t("unsent")}</Text>
									<Button data-dictation-start={card.way} onClick={() => agree(card.way)}>
										{t("start")}
									</Button>
								</>
							) : card === undefined ? null : (
								<>
									<Popover.Title>{t("failed")}</Popover.Title>
									<Text role="alert">{card.error}</Text>
									{card.audio === undefined ? null : (
										<span className={styles.choice}>
											<Button data-dictation-again="" onClick={() => void write(card.audio!)}>
												{t("again")}
											</Button>
											<Button data-dictation-forget="" hierarchy="tertiary" onClick={forget}>
												{t("drop")}
											</Button>
										</span>
									)}
								</>
							)}
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
		</span>
	);
}

function Elapsed({ since }: { readonly since: number }) {
	const [now, setNow] = useState(since);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 500);
		return () => clearInterval(timer);
	}, []);
	const seconds = Math.max(0, Math.floor((now - since) / 1000));
	return (
		<span className={styles.elapsed}>{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}</span>
	);
}
