// The pictures a call answered with, once its card is open. The transcript holds only where they are; their bytes come
// from the conversation, with the reader's own right to read it, as Pi Roam's steps view loads them.
import { ImageViewer, type ImageViewerItem } from "@earendil-works/elanor-react";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useMessages, useSheet } from "@earendil-works/pi-roam/v1/web";
import type { ShownImage, ToolCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { use, useEffect, useEffectEvent, useMemo, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./tool-call.module.css";
import { AroundCall, Section } from "./tool-parts.tsx";

const NO_READ = [] as const;
const SHEET = "tool-pictures";

type Loaded = "loading" | "failed" | ImageViewerItem;

/** `name`: what they show, where that is known (a file). */
export function Pictures({ call, name }: { readonly call: ToolCall; readonly name?: string }) {
	const { t } = useMessages(messages);
	const { images } = call;
	const loaded = usePictures(call, name);
	const [handle] = useState(() => ImageViewer.createHandle<ImageViewerItem>());
	const sheet = useSheet();
	if (images.length === 0) return null;
	const pictures = loaded.filter((each) => typeof each === "object");
	return (
		<Section label={name === undefined ? t("toolPictures", images.length) : undefined}>
			<div className={styles.pictures}>
				{loaded.map((picture, index) =>
					typeof picture === "string" ? (
						// biome-ignore lint/suspicious/noArrayIndexKey: a call's pictures never change.
						<span className={styles.faint} key={index}>
							{t(picture === "loading" ? "pictureLoading" : "pictureGone")}
						</span>
					) : (
						<ImageViewer.Trigger
							className={styles.picture}
							handle={handle}
							index={pictures.indexOf(picture)}
							key={picture.src}
							pictures={pictures}
						>
							<img alt={picture.alt} height={picture.height} src={picture.src} width={picture.width} />
						</ImageViewer.Trigger>
					),
				)}
			</div>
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
		</Section>
	);
}

/** Each of the call's pictures, as far as it came. */
function usePictures({ images, session }: ToolCall, name: string | undefined): readonly Loaded[] {
	const { t } = useMessages(messages);
	const { conversation } = use(AroundCall);
	const wanted = images.length > 0 && conversation !== undefined;
	const hold = useHeld(AgentConversation, wanted ? { session, conversation } : undefined, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const read = held?.can.read;
	const { overlap } = useAction(held);
	const load = useEffectEvent((image: ShownImage) => overlap((ctx) => read!.image(image.ref, ctx)));
	const [found, setFound] = useState<ReadonlyMap<number, Loaded>>(new Map());
	const mayRead = read !== undefined;
	// A call is made anew with every change of it, its pictures only once.
	const same = JSON.stringify(images.map(({ ref }) => ref));
	// biome-ignore lint/correctness/useExhaustiveDependencies: `same` stands for the pictures.
	useEffect(() => {
		if (!mayRead) return;
		let gone = false;
		const urls: string[] = [];
		const put = (index: number, state: Loaded) => setFound((before) => new Map(before).set(index, state));
		for (const [index, image] of images.entries())
			void load(image).then(async (answer) => {
				if (gone) return;
				if (answer.kind === "failed") return put(index, "failed");
				const bytes = answer.value as Uint8Array<ArrayBuffer>;
				const src = URL.createObjectURL(new Blob([bytes], { type: image.mimeType }));
				urls.push(src);
				const drawn = new Image();
				drawn.src = src;
				try {
					await drawn.decode();
				} catch {
					if (!gone) put(index, "failed");
					return;
				}
				if (gone) return;
				put(index, { src, alt: "", width: drawn.naturalWidth, height: drawn.naturalHeight });
			});
		return () => {
			gone = true;
			for (const url of urls) URL.revokeObjectURL(url);
		};
	}, [same, mayRead]);
	const none = !wanted || hold.kind === "unavailable" || hold.kind === "failed" || (hold.kind === "ready" && !mayRead);
	return useMemo(
		() =>
			images.map((_, index) => {
				const state = none ? "failed" : (found.get(index) ?? "loading");
				return typeof state === "string"
					? state
					: { ...state, alt: name ?? t("pictureOf", index + 1, images.length) };
			}),
		[images, found, none, name, t],
	);
}
