import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { StopCircleIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { AnswerFootProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState, useSyncExternalStore } from "react";
import { VolumeUpIcon } from "../shared/icons.tsx";
import { messages } from "./messages.ts";
import { currentReader, read, stop, watchReader } from "./speech.ts";

/** The button under an answer. Reading ends with it, so nothing speaks that can't be stopped. */
export function ReadAloud({ answer }: Pick<AnswerFootProps, "answer">) {
	const { t } = useMessages(messages);
	const [me] = useState<object>(() => ({}));
	const reading = useSyncExternalStore(watchReader, currentReader) === me;
	const [silent, setSilent] = useState(false);
	useEffect(() => {
		if (!("speechSynthesis" in window)) return;
		// A browser loads its voices at the first ask.
		speechSynthesis.getVoices();
		const leave = () => stop(me);
		window.addEventListener("pagehide", leave);
		return () => {
			window.removeEventListener("pagehide", leave);
			leave();
		};
	}, [me]);
	if (!("speechSynthesis" in window)) return null;
	const label = t(silent ? "noVoice" : reading ? "stop" : "read");
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						aria-label={label}
						data-aloud={silent ? "silent" : reading ? "reading" : "idle"}
						onClick={() => (reading ? stop(me) : setSilent(!read(me, answer.markdown)))}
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
