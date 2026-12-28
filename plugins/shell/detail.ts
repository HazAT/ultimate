// The sidebar's least detail for whoever never turned its ◇: Pi Roam starts its switch at "content", Ultimate at "none".
// Who chose keeps the choice: Pi Roam keeps it per person and device in its page slot `pi.coding.sidebar`, read here
// where it stores it, as `unsentTo` in tabs-now.ts reads the message box's.
import type { PersonId } from "@earendil-works/pi-roam/v1";
import { useMe } from "@earendil-works/pi-roam/v1/web";
import type { RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect } from "react";

/** Each person this page set the switch for: once, so a storage that keeps nothing never takes back a later turn. */
const started = new Set<PersonId>();

/** Turns the switch to its least detail where this person never turned it on this device. */
export function useLeastDetailFirst(model: RailModel): void {
	const me = useMe();
	const person = me?.kind === "person" ? me.person : undefined;
	const { showThings } = model;
	useEffect(() => {
		if (person === undefined || started.has(person)) return;
		started.add(person);
		if (!chosen(person)) showThings("none");
	}, [person, showThings]);
}

/** Whether `person` has a record of the switch on this device. */
function chosen(person: PersonId): boolean {
	// biome-ignore lint/plugin/empty-fallback: storage refused: nothing to keep a choice in, so none was made.
	try {
		return localStorage.getItem(`pi.page-slot:${person}:pi.coding.sidebar:`) !== null;
	} catch {
		return false;
	}
}
