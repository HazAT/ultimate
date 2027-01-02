// A recording's pictures full screen, each with what was said and drawn at it. They are read as the reader, by Pi Roam's own
// rule for a session's uploads.
import { ImageViewer, type ImageViewerItem } from "@earendil-works/elanor-react";
import { reportError } from "@earendil-works/pi-roam/v1";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { useAction, useHeld, useMessages, useSheet } from "@earendil-works/pi-roam/v1/web";
import type { LookProps } from "@earendil-works/pi-roam/v1/web/mentions";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Recording, Shot } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./recordings.module.css";
import { clock } from "./words.ts";

type Item = ImageViewerItem & { readonly shot: Shot };

const NO_READ = [] as const;
const SHEET = "ultimate-recording";
const ZOOM = {};

export function RecordingLook({ subject, where, origin, ended }: LookProps<Recording>) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const [handle] = useState(() => ImageViewer.createHandle<Item>());
	const hold = useHeld(Files, { workspace: where.workspace, machine: subject.machine }, NO_READ);
	const pictures = useMemo(
		() =>
			subject.shots.map((shot, at) => ({
				shot,
				src: subject.thumb ?? "",
				alt: t("picture", at + 1, subject.shots.length),
				width: shot.width,
				height: shot.height,
			})),
		[subject, t],
	);
	useEffect(() => {
		handle.open({ pictures, index: 0 }, origin);
	}, [handle, pictures, origin]);
	const closed = useCallback(() => ended("closed"), [ended]);
	return (
		<ImageViewer.Root
			handle={handle}
			onOpenChange={(open) => (open ? sheet.open(SHEET, { ended: closed }) : sheet.close())}
			open={sheet.isOpen(SHEET)}
		>
			<ImageViewer.Popup className={styles.viewer} data-ultimate-recording="viewer" zoom={ZOOM}>
				<ImageViewer.Picture<Item>
					className={styles.stage}
					renderItem={({ shot, alt }) => <Picture alt={alt} hold={hold} path={shot.path} />}
				/>
				<ImageViewer.Count>{(at, all) => t("picture", at + 1, all)}</ImageViewer.Count>
				<Words />
				<ImageViewer.Close aria-label={t("close")} />
				<ImageViewer.Previous aria-label={t("previous")} />
				<ImageViewer.Next aria-label={t("next")} />
			</ImageViewer.Popup>
		</ImageViewer.Root>
	);
}

/** What was said and drawn at the picture shown. */
function Words() {
	const { t } = useMessages(messages);
	const { shot } = ImageViewer.usePicture<Item>().picture;
	const drew = shot.drew.map(({ shape, on }) => t("drew", shape, on));
	return (
		// Anew for each picture, so that the next one's words start at their top.
		// biome-ignore lint/a11y/noNoninteractiveTabindex: long words scroll by the keyboard too.
		<section aria-label={t("words")} className={styles.words} key={shot.path} tabIndex={0}>
			<p className={styles.facts}>{[clock(shot.at), ...drew].join(" · ")}</p>
			<p>{shot.said === "" ? t("nothingSaid") : shot.said}</p>
		</section>
	);
}

/** The picture at `path`, loaded when it or a neighbour is shown. */
function Picture(props: {
	readonly path: string;
	readonly alt: string;
	readonly hold: ReturnType<typeof useHeld<typeof Files, typeof NO_READ>>;
}) {
	const { path, alt, hold } = props;
	const { t } = useMessages(messages);
	const files = hold.kind === "ready" ? hold.held.plain : undefined;
	const { overlap } = useAction(hold.kind === "ready" ? hold.held : undefined);
	const [src, setSrc] = useState<string | "failed">();
	useEffect(() => {
		if (files === undefined) return;
		const left = new AbortController();
		let url: string | undefined;
		void (async () => {
			const address = await overlap((ctx) => files.download({ path, lasts: "once" }, ctx));
			if (left.signal.aborted) return;
			if (address.kind === "failed") return setSrc("failed");
			const answer = await fetch(address.value.url, { signal: left.signal });
			if (!answer.ok) return setSrc("failed");
			const bytes = await answer.blob();
			if (left.signal.aborted) return;
			url = URL.createObjectURL(bytes);
			setSrc(url);
		})().catch((error: unknown) => {
			if (left.signal.aborted) return;
			reportError(`recordings: ${path}`, error);
			setSrc("failed");
		});
		return () => {
			left.abort();
			if (url !== undefined) URL.revokeObjectURL(url);
		};
	}, [files, path, overlap]);
	if (src === "failed" || hold.kind === "failed" || hold.kind === "unavailable")
		return <span className={styles.failed}>{t("failed")}</span>;
	return src === undefined ? (
		<span />
	) : (
		<img alt={alt} data-image-viewer-picture="" draggable={false} onError={() => setSrc("failed")} src={src} />
	);
}
