// When a person's message gets the line, and its words. The line is the model's alone: it stands beside the message, and
// the model reads it as it reads the sender block.
//
// The time is written on the person's first message the model sees, on the first after a summary or a handoff, after an
// hour of quiet (since the newest entry: an input, a step, an answer) and on a new day. The device is written when its
// kind differs from the last one the model was told for this person, so it is told again after a summary too, and
// always while another message of theirs waits in the queue: the order the model reads those in isn't known yet, and a
// device said twice costs less than one left out. Once there is a line, it holds the time. Only the person's
// own typed messages count as telling: a card's answer or a widget's send (drawn inputs) gets no line.

import type { PersonId } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import type { Device } from "./contract.ts";

const HOUR = 3_600_000;

/** The part of Durable's context view the line looks at: the newest head marker, then the entries the model sees. */
export type Seen = { readonly head: EntryRecord | undefined; readonly entries: readonly EntryRecord[] };

/** An input's asides, by position (the harness's `asideParts`). */
export type Asides = (
	parts: readonly unknown[],
	entry: { readonly kind: string; readonly data?: unknown },
) => readonly unknown[];

/** An input that waits in the queue: its entry and its message's parts, oldest first. */
export type Queued = {
	readonly entry: { readonly kind: string; readonly data?: unknown };
	readonly parts: readonly unknown[];
};

/** What the model already knows of `person`: when the conversation last moved, and the device it was last told. */
type Known = { readonly lastAt: number | undefined; readonly told: boolean; readonly device: Device | undefined };

/** The line for `person`'s message sent at `sentAt` from `device` (`null`: not known), or none. */
export function stampLine(
	seen: Seen,
	queued: boolean,
	asides: Asides,
	person: PersonId,
	sentAt: number,
	device: Device | null,
	zone: string,
): string | undefined {
	const known = knownOf(seen, asides, person);
	const idle = known.lastAt === undefined ? undefined : sentAt - known.lastAt;
	const time =
		!known.told ||
		known.lastAt === undefined ||
		(idle !== undefined && idle >= HOUR) ||
		dayOf(known.lastAt, zone) !== dayOf(sentAt, zone);
	const changed = device !== null && (queued || device !== known.device);
	if (!time && !changed) return undefined;
	return [
		`<sent at="${when(sentAt, zone)}"`,
		...(idle !== undefined && idle >= HOUR ? [` idle="${span(idle)}"`] : []),
		...(changed ? [` device="${device}"`] : []),
		"/>",
	].join("");
}

function knownOf(seen: Seen, asides: Asides, person: PersonId): Known {
	const { head, entries } = seen;
	let lastAt: number | undefined;
	let told: boolean | undefined;
	for (let at = entries.length - 1; at >= 0; at--) {
		const entry = entries[at]!;
		if (head !== undefined && entry.id === head.id) continue;
		lastAt ??= newestOf(entry);
		if (!typedBy(entry, person)) continue;
		// Its newest message tells whether one came after the summary: the entries a summary kept come before it.
		told ??= head === undefined || Number(entry.id) > Number(head.id);
		const device = deviceIn(asides(entry.model?.[0]?.content as readonly unknown[], entry));
		if (device !== undefined) return { lastAt, told, device };
	}
	return { lastAt, told: told ?? false, device: undefined };
}

/** Whether `entry` is a message `person` typed: a card's answer or a widget's send (a drawn input) gets no line. */
export function typedBy(entry: { readonly kind: string; readonly data?: unknown }, person: PersonId): boolean {
	const author = entry.kind === INPUT_ENTRY ? inputAuthor(entry) : undefined;
	return author?.kind === "person" && author.person === person;
}

/** The newest time of an entry's messages; none for one the model doesn't read. */
function newestOf(entry: EntryRecord): number | undefined {
	const times = (entry.model ?? []).map((message) => message.timestamp).filter((time) => typeof time === "number");
	return times.length === 0 ? undefined : Math.max(...times);
}

const DEVICE = /^<sent\b[^>]*\bdevice="(phone|tablet|computer)"/;

function deviceIn(parts: readonly unknown[]): Device | undefined {
	for (const part of parts) {
		const text = (part as { readonly text?: unknown }).text;
		const found = typeof text === "string" ? DEVICE.exec(text) : null;
		if (found !== null) return found[1] as Device;
	}
	return undefined;
}

/** "Fri 1 Jan 2027 09:12 CET". */
function when(at: number, zone: string): string {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-GB", {
			timeZone: zone,
			weekday: "short",
			day: "numeric",
			month: "short",
			year: "numeric",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
			timeZoneName: "short",
		})
			.formatToParts(at)
			.map(({ type, value }) => [type, value]),
	);
	return `${parts.weekday} ${parts.day} ${parts.month} ${parts.year} ${parts.hour}:${parts.minute} ${parts.timeZoneName}`;
}

function dayOf(at: number, zone: string): string {
	return new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(at);
}

/** "3 h" up to two days, then "4 d". */
function span(ms: number): string {
	const hours = Math.floor(ms / HOUR);
	return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}
