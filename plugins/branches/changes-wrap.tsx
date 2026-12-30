// Pi Roam's diffs in the Changes pane scroll a long line sideways, where the rest of a change is easily missed. Here they wrap,
// unless the reader turns that off with a key first among the pane's head tools, remembered on this device. The pane has no place
// for a part of ours: the key stands before its Refresh (`data-vcs-refresh`), and `changes.module.css` wraps the rows found by
// their `data-vcs-…` names. Where one of them changes, the key is missing or the diffs scroll as before.
import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { WrapTextIcon } from "../shared/icons.tsx";
import styles from "./changes.module.css";
import { messages } from "./messages.ts";

const REMEMBERED = "ultimate.branches.unwrapped";

export function WrapKey({ pane }: { readonly pane: Element }) {
	const { t } = useMessages(messages);
	const [wrap, setWrap] = useState(() => localStorage.getItem(REMEMBERED) === null);
	const [place] = useState(() => {
		const span = document.createElement("span");
		span.style.display = "contents";
		return span;
	});
	useLayoutEffect(() => {
		pane.toggleAttribute("data-ultimate-wrap", wrap);
		return () => pane.removeAttribute("data-ultimate-wrap");
	}, [pane, wrap]);
	// The head is drawn anew when the pane reads its repository again.
	useLayoutEffect(() => {
		const put = () => {
			const tools = pane.querySelector("[data-vcs-refresh]")?.parentElement;
			if (tools && tools.firstChild !== place) tools.prepend(place);
		};
		put();
		const observer = new MutationObserver(put);
		observer.observe(pane, { childList: true, subtree: true });
		return () => {
			observer.disconnect();
			place.remove();
		};
	}, [pane, place]);
	const press = () => {
		if (wrap) localStorage.setItem(REMEMBERED, "");
		else localStorage.removeItem(REMEMBERED);
		setWrap(!wrap);
	};
	return createPortal(
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						aria-label={t("wrapLines")}
						aria-pressed={wrap}
						className={styles.wrapKey}
						data-ultimate-wrap-key=""
						hierarchy="tertiary"
						onClick={press}
					/>
				}
			>
				<WrapTextIcon />
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>{t("wrapLines")}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>,
		place,
	);
}
