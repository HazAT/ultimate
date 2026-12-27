import { plugin } from "@earendil-works/pi-roam/v1/web";

const setupWeb = plugin("ultimate.setup");

/** Never opened and in no menu: it only has Pi Roam mount the greeting for readers beside each chat. */
export const GreetingPart = setupWeb.sidePart<undefined>("greeting");
