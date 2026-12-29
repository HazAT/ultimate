// The back key at the start of the title bar wherever Pi Roam draws its mark to Home there: a page of an app without a
// sidebar of its own (Media, Plugins, Home) and a thing's settings. It goes back as the browser's Back; in a tab opened
// on that page, with nothing to go back to, Home. On a desktop Escape does the same, unless something on the page takes
// it first: a field, a dialog, a menu, a video full screen, or a handler that said so (`defaultPrevented`).
import { IconButton } from "@earendil-works/elanor-react";
import { ArrowBackIcon, homePath, navigate, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { messages } from "./messages.ts";
import styles from "./title-bar.module.css";

/** Back, or Home where this tab has no page of the Pi's before this one. */
function goBack() {
	if (navigation.canGoBack) history.back();
	else navigate(homePath([]));
}

/** Whether Escape is for something on the page rather than for the page itself. */
function taken(event: KeyboardEvent): boolean {
	if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
		return true;
	if (document.fullscreenElement !== null) return true;
	const at = event.target instanceof Element ? event.target : null;
	if (at?.closest("input, textarea, select, [contenteditable], [role='textbox']")) return true;
	return (
		document.querySelector("dialog[open], [aria-modal='true'], [role='menu'], [role='listbox'], :popover-open") !==
		null
	);
}

export function BackKey({ form }: { readonly form: "desktop" | "phone" | "row" }) {
	const { t } = useMessages(messages);
	useEffect(() => {
		if (form === "phone") return;
		const listen = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || taken(event)) return;
			event.preventDefault();
			goBack();
		};
		window.addEventListener("keydown", listen);
		return () => window.removeEventListener("keydown", listen);
	}, [form]);
	return (
		<IconButton
			aria-label={t("back")}
			className={styles.back}
			data-ultimate-back=""
			hierarchy="tertiary"
			onClick={goBack}
			title={form === "phone" ? undefined : t("backEsc")}
		>
			<ArrowBackIcon />
		</IconButton>
	);
}
