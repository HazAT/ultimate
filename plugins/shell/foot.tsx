// The sidebar's foot is Pi Roam's; its way to the Inbox says how much waits there, and what is only to read apart from it, as
// all of Ultimate does. The number itself is drawn by inbox.css, as Pi Roam gives its dot no other place.
import { usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { RailFootView } from "@earendil-works/pi-roam/v1/web/coding";
import type { ComponentProps, ComponentType } from "react";
import { useInWords } from "./marks.tsx";
import { InInboxNow } from "./tabs-now.ts";

type FootProps = ComponentProps<typeof RailFootView>;

export function FootWithInbox({ BuiltIn, model }: FootProps & { readonly BuiltIn: ComponentType<FootProps> }) {
	const [now] = usePageSlot(InInboxNow);
	const words = useInWords()(now);
	const { inbox } = model;
	if (inbox === undefined || now === undefined) return <BuiltIn model={model} />;
	const label = words === undefined ? inbox.tip : `${inbox.tip}, ${words}`;
	return <BuiltIn model={{ ...model, inbox: { ...inbox, label, waiting: words !== undefined } }} />;
}
