// The pictures a call answered with, once its card is open. The transcript holds only where they are; their bytes come
// from the conversation, with the reader's own right to read it, as Pi Roam's steps view loads them.
import { ImageViewer, type ImageViewerItem } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useMessages, useSheet } from "@earendil-works/pi-roam/v1/web";
import type { ShownImage, ToolCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { use, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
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
	const loaded = useImages(session, conversation, images, { wanted: true });
	return useMemo(
		() =>
			loaded.map((state, index) =>
				typeof state === "string" ? state : { ...state, alt: name ?? t("pictureOf", index + 1, images.length) },
			),
		[loaded, name, t, images.length],
	);
}

/** A picture loaded, with `thumb`, a small copy of it, where one was asked for. */
export type Picture = ImageViewerItem & { readonly thumb?: string };

/**
 * Each of `images` as far as it came, read from the conversation with the reader's own right. More may come: what was read stays.
 * `wanted`: whether to read them now. `thumbs`: also a small copy, so high in CSS pixels, which a row of many draws cheaply.
 */
export function useImages(
	session: SessionId,
	conversation: ConversationKey | undefined,
	images: readonly ShownImage[],
	{ wanted, thumbs }: { readonly wanted: boolean; readonly thumbs?: number },
): readonly ("loading" | "failed" | Picture)[] {
	const any = images.length > 0 && conversation !== undefined;
	const hold = useHeld(AgentConversation, any && wanted ? { session, conversation } : undefined, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const read = held?.can.read;
	const { overlap } = useAction(held);
	const load = useEffectEvent((image: ShownImage) => overlap((ctx) => read!.image(image.ref, ctx)));
	const [found, setFound] = useState<ReadonlyMap<string, "failed" | Picture>>(new Map());
	const mayRead = read !== undefined;
	// A run is drawn anew with every change of it: only pictures that weren't read yet are read.
	const keys = images.map(({ ref }) => JSON.stringify(ref));
	const same = keys.join("\n");
	const started = useRef<{ readonly urls: string[]; readonly keys: Set<string>; gone: boolean }>(undefined);
	useEffect(() => {
		const now = { urls: [], keys: new Set<string>(), gone: false };
		started.current = now;
		setFound(new Map());
		return () => {
			now.gone = true;
			for (const url of now.urls) URL.revokeObjectURL(url);
		};
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `same` stands for the pictures.
	useEffect(() => {
		const now = started.current!;
		if (!mayRead) return;
		const put = (key: string, state: "failed" | Picture) => {
			if (!now.gone) setFound((before) => new Map(before).set(key, state));
		};
		for (const [index, image] of images.entries()) {
			const key = keys[index]!;
			if (now.keys.has(key)) continue;
			now.keys.add(key);
			void load(image).then(async (answer) => {
				if (now.gone) return;
				if (answer.kind === "failed") return put(key, "failed");
				const blob = new Blob([answer.value as Uint8Array<ArrayBuffer>], { type: image.mimeType });
				const drawn = await decoded(blob, thumbs);
				if (drawn === undefined) return put(key, "failed");
				const src = URL.createObjectURL(blob);
				const thumb = drawn.thumb && URL.createObjectURL(drawn.thumb);
				now.urls.push(src, ...(thumb === undefined ? [] : [thumb]));
				put(key, { src, alt: "", width: drawn.width, height: drawn.height, ...(thumb && { thumb }) });
			});
		}
	}, [same, mayRead]);
	const none = !any || hold.kind === "unavailable" || hold.kind === "failed" || (hold.kind === "ready" && !mayRead);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `same` stands for the keys.
	return useMemo(() => keys.map((key) => (none ? "failed" : (found.get(key) ?? "loading"))), [same, found, none]);
}

/** A picture's size, and a copy `thumbs` CSS pixels high for this screen; nothing for what isn't a picture the browser can draw. */
async function decoded(blob: Blob, thumbs: number | undefined) {
	let full: ImageBitmap;
	// biome-ignore lint/plugin/empty-fallback: what the browser can't draw shows as a picture that can't be shown.
	try {
		full = await createImageBitmap(blob);
	} catch {
		return undefined;
	}
	const { width, height } = full;
	if (thumbs === undefined) {
		full.close();
		return { width, height };
	}
	const high = Math.min(height, Math.round(thumbs * Math.min(devicePixelRatio, 3)));
	const small = await createImageBitmap(full, { resizeHeight: high, resizeQuality: "high" });
	full.close();
	const canvas = new OffscreenCanvas(small.width, small.height);
	canvas.getContext("2d")!.drawImage(small, 0, 0);
	small.close();
	return { width, height, thumb: await canvas.convertToBlob({ type: "image/webp", quality: 0.85 }) };
}
