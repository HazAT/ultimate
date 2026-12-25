// A question's pictures, from the conversation they were read in: Pi Roam hands them to whoever may read it.
import { ImageViewer, type ImageViewerItem } from "@earendil-works/elanor-react";
import { reportError, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useMessages, useSheet } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import styles from "./ask.module.css";
import type { Picture } from "./contract.ts";
import { messages } from "./messages.ts";

const NO_READ = [] as const;
const SHEET = "ask-pictures";

type Loaded = ImageViewerItem | "failed" | undefined;

export function Pictures(props: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly pictures: readonly Picture[];
}) {
	const { session, conversation, pictures } = props;
	const { t } = useMessages(messages);
	const hold = useHeld(AgentConversation, { session, conversation }, NO_READ);
	const feed = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(feed);
	const [loaded, setLoaded] = useState<readonly Loaded[]>([]);
	const [round, setRound] = useState(0);
	const handle = useMemo(() => ImageViewer.createHandle<ImageViewerItem>(), []);
	const sheet = useSheet();
	// biome-ignore lint/correctness/useExhaustiveDependencies: a round is another try.
	useEffect(() => {
		const read = feed?.can.read;
		if (read === undefined) return;
		let current = true;
		const urls: string[] = [];
		setLoaded(pictures.map(() => undefined));
		for (const [at, { ref, name, type }] of pictures.entries())
			void (async () => {
				let got: Loaded = "failed";
				const bytes = await overlap((ctx) => read.image(ref, ctx));
				if (!current) return;
				if (bytes.kind === "done") {
					const src = URL.createObjectURL(new Blob([bytes.value as Uint8Array<ArrayBuffer>], { type }));
					urls.push(src);
					try {
						const image = new Image();
						image.src = src;
						await image.decode();
						got = { src, width: image.naturalWidth, height: image.naturalHeight, alt: name, filename: name };
					} catch (error) {
						reportError(`ask: picture ${name}`, error);
					}
				}
				if (current) setLoaded((all) => pictures.map((_, each) => (each === at ? got : all[each])));
			})();
		return () => {
			current = false;
			for (const url of urls) URL.revokeObjectURL(url);
		};
	}, [feed, pictures, overlap, round]);
	const gallery = loaded.filter((each) => each !== undefined && each !== "failed");
	const settled = loaded.length === pictures.length && loaded.every((each) => each !== undefined);
	return (
		<>
			<ul className={styles.pictures} data-count={pictures.length === 1 ? "one" : undefined}>
				{pictures.map(({ name }, at) => {
					const picture = loaded[at];
					return (
						// biome-ignore lint/suspicious/noArrayIndexKey: a question's pictures never change.
						<li key={at}>
							{picture === "failed" || hold.kind === "unavailable" || hold.kind === "failed" ? (
								<span className={styles.missing}>
									{t("pictureFailed")}
									<button className={styles.quietButton} onClick={() => setRound(round + 1)} type="button">
										{t("retry")}
									</button>
								</span>
							) : picture !== undefined && settled ? (
								<ImageViewer.Trigger
									aria-label={t("pictureNamed", name)}
									className={styles.picture}
									handle={handle}
									index={gallery.indexOf(picture)}
									pictures={gallery}
								>
									<img alt="" src={picture.src} />
								</ImageViewer.Trigger>
							) : (
								<span aria-hidden="true" className={styles.picture} />
							)}
							<span className={styles.pictureName}>{name}</span>
						</li>
					);
				})}
			</ul>
			<ImageViewer.Root
				handle={handle}
				onOpenChange={(open) => (open ? sheet.open(SHEET) : sheet.close())}
				open={sheet.isOpen(SHEET)}
			>
				<ImageViewer.Popup data-ask-viewer="" label={(at, all) => t("picture", at + 1, all)}>
					<ImageViewer.Picture />
					<ImageViewer.Count>{(at, all) => t("picture", at + 1, all)}</ImageViewer.Count>
					<ImageViewer.Close aria-label={t("viewerClose")} />
					<ImageViewer.Previous aria-label={t("viewerPrevious")} />
					<ImageViewer.Next aria-label={t("viewerNext")} />
				</ImageViewer.Popup>
			</ImageViewer.Root>
		</>
	);
}
