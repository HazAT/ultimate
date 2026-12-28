import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { PluginInfo, type PluginName } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { StopCircleIcon, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { AnswerPlace, LayerProps } from "../shared/answer-foot.tsx";
import { VolumeUpIcon } from "../shared/icons.tsx";
import { messages } from "./messages.ts";
import { currentReader, read, stop, watchReader } from "./speech.ts";
import { resolved, VoiceMode, VoicePreference, VoiceService } from "./voice-mode.ts";

const SERVICE = ["setup", "voices"] as const;
const MODE = ["on"] as const;
const NOTHING = [] as const;
const NO_PARAMS = {};
const VOICE_PLUGIN = { name: "badlogic.voice" as PluginName };
const INFO = ["info"] as const;

/**
 * The key, only where voice mode is installed: holding its contracts where no plugin serves them would leave the
 * server and each worker waiting for them, and logging it as a fault, on every Pi without voice mode.
 */
export function ReadAloud(props: Pick<LayerProps, "answer"> & { readonly place: AnswerPlace }) {
	const voice = useHeld(PluginInfo, VOICE_PLUGIN, INFO);
	if (voice.kind !== "ready" || voice.held.data.info === null) return null;
	return <Key {...props} />;
}

/**
 * The key under an answer, where voice mode can read it: its speech server ready, the person may send to the chat's
 * agent (voice mode's room is theirs only then), and their voice mode is off here (it reads answers itself then).
 */
function Key({ answer, place }: Pick<LayerProps, "answer"> & { readonly place: AnswerPlace }) {
	const { t } = useMessages(messages);
	const where = useMemo(
		() => ({ session: place.session, conversation: place.conversation }),
		[place.session, place.conversation],
	);
	const service = useHeld(VoiceService, NO_PARAMS, SERVICE);
	const chat = useHeld(AgentConversation, where, NOTHING);
	const mode = useHeld(VoiceMode, where, MODE);
	const [choice] = usePreference(VoicePreference);
	const held = service.kind === "ready" ? service.held : undefined;
	const { overlap } = useAction(held);
	const [me] = useState<object>(() => ({}));
	const reading = useSyncExternalStore(watchReader, currentReader) === me;
	const [failure, setFailure] = useState<string>();
	useEffect(() => {
		const leave = () => stop(me);
		window.addEventListener("pagehide", leave);
		return () => {
			window.removeEventListener("pagehide", leave);
			leave();
		};
	}, [me]);
	const voices = held?.data.voices;
	const setUp = held?.data.setup.state === "ready";
	const voiceModeOn = mode.kind === "ready" && mode.held.data.on;
	const ready = setUp && voices != null && chat.kind === "ready" && chat.held.can.send !== undefined && !voiceModeOn;
	if (!ready && !reading) return null;
	const press = () => {
		if (reading) return stop(me);
		setFailure(undefined);
		read(me, {
			address: async () => {
				const done = await overlap((ctx) => held!.plain.roomUrl(where, ctx));
				if (done.kind === "failed") throw new Error(done.error);
				return done.value.url;
			},
			markdown: answer.markdown,
			voice: resolved(voices!, choice),
			failed: setFailure,
		});
	};
	const label = reading ? t("stop") : failure === undefined ? t("read") : t("failed", failure);
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						aria-label={label}
						data-aloud={reading ? "reading" : failure === undefined ? "idle" : "failed"}
						onClick={press}
						onMouseDown={(event) => event.preventDefault()}
					>
						{reading ? <StopCircleIcon /> : <VolumeUpIcon />}
					</IconButton>
				}
			/>
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>{label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}
