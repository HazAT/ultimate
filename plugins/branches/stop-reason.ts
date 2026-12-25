// Why a branch stopped, in the page's language: it is stored in English.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";

export function useStopReason(): (reason: string) => string {
	const { t } = useMessages(messages);
	return (reason) => t("stopReason", reason);
}
