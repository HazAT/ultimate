// The pictures an agent saw in a run, small under its folded line: the first few, and a key to all of them. Each opens large, as
// in an opened card. They are read only once the line comes near the screen, and drawn from small copies.
import { ImageViewer } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useMessages, useSheet } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useRef, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./run-line.module.css";
import type { RunStep } from "./run-line-part.ts";
import { type Picture, useImages } from "./tool-pictures.tsx";

/** How many stand in a row where it is wide, and where it is narrow (`run-line.module.css`). */
const WIDE = 6;
const NARROW = 3;
/** Their height in CSS pixels: two cells. */
const HIGH = 48;
const SHEET = "run-pictures";

export function RunPictures({
	session,
	conversation,
	steps,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly steps: readonly RunStep[];
}) {
	const { t } = useMessages(messages);
	const images = useMemo(
		() => steps.flatMap((step) => (step.kind === "call" && !step.streaming ? step.call.images : [])),
		[steps],
	);
	const [row, near] = useNear(images.length > 0);
	const loaded = useImages(session, conversation, images, { wanted: near, thumbs: HIGH });
	const [handle] = useState(() => ImageViewer.createHandle<Picture>());
	const sheet = useSheet();
	if (images.length === 0) return null;
	const pictures = loaded.flatMap((each, index) =>
		typeof each === "object" ? [{ ...each, alt: t("pictureOf", index + 1, images.length) }] : [],
	);
	const at = (index: number) => loaded.slice(0, index).filter((each) => typeof each === "object").length;
	const more = (shown: number) =>
		images.length > shown ? (
			<button
				aria-label={t("picturesAll", images.length)}
				className={styles.more}
				data-shown={shown}
				data-ultimate-key=""
				disabled={pictures.length === 0}
				onClick={(event) =>
					handle.open({ pictures, index: Math.min(at(shown), pictures.length - 1) }, event.currentTarget)
				}
				type="button"
			>
				+{images.length - shown}
			</button>
		) : null;
	return (
		<div className={styles.pictures} ref={row}>
			{images.slice(0, WIDE).map((image, index) => {
				const state = loaded[index]!;
				const ratio = { aspectRatio: `${image.width ?? 16} / ${image.height ?? 10}` };
				if (typeof state === "string")
					return (
						// biome-ignore lint/suspicious/noArrayIndexKey: a run's pictures only grow at its end.
						<span className={styles.thumb} data-state={state} key={index} style={ratio} />
					);
				const picture = pictures[at(index)]!;
				return (
					<ImageViewer.Trigger
						className={styles.thumb}
						handle={handle}
						index={at(index)}
						// biome-ignore lint/suspicious/noArrayIndexKey: as above.
						key={index}
						pictures={pictures}
						style={{ aspectRatio: `${picture.width} / ${picture.height}` }}
					>
						<img alt={picture.alt} decoding="async" height={HIGH} src={state.thumb} />
					</ImageViewer.Trigger>
				);
			})}
			{more(NARROW)}
			{more(WIDE)}
			<ImageViewer.Root
				handle={handle}
				onOpenChange={(open) => (open ? sheet.open(SHEET) : sheet.close())}
				open={sheet.isOpen(SHEET)}
			>
				<ImageViewer.Popup>
					<ImageViewer.Picture />
					<ImageViewer.Close aria-label={t("pictureClose")} />
					<ImageViewer.Previous aria-label={t("picturePrevious")} />
					<ImageViewer.Next aria-label={t("pictureNext")} />
				</ImageViewer.Popup>
			</ImageViewer.Root>
		</div>
	);
}

/** Whether an element came near the screen once: from then on it stays so. */
function useNear(shown: boolean) {
	const element = useRef<HTMLDivElement>(null);
	const [near, setNear] = useState(false);
	useEffect(() => {
		if (near || !shown) return;
		const observer = new IntersectionObserver((entries) => setNear(entries.some((each) => each.isIntersecting)), {
			rootMargin: "100% 0px",
		});
		observer.observe(element.current!);
		return () => observer.disconnect();
	}, [near, shown]);
	return [element, near] as const;
}
