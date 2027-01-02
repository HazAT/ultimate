// When a person's message gets the line, and its words. The line is the model's alone: it stands beside the message, and
// the model reads it as it reads the sender block.
//
// The time is written on the person's first message the model sees, on the first after a summary or a handoff, after an
// hour of quiet (since the newest entry: an input, a step, an answer) and on a new day. The device is written when any
// part of it (kind, host, browser) differs from the last one the model was told for this person, so it is told again
// after a summary too, and
// always while another message of theirs waits in the queue: the order the model reads those in isn't known yet, and a
// device said twice costs less than one left out. Once there is a line, it holds the time. Only the person's
// own typed messages count as telling: a card's answer or a widget's send (drawn inputs) gets no line.

import type { PersonId } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import type { Device, Kind, Told } from "./contract.ts";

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
type Known = { readonly lastAt: number | undefined; readonly told: boolean; readonly device: string | undefined };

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
	const named = device === null ? "" : deviceText(device);
	const changed = named !== "" && (queued || named !== known.device);
	if (!time && !changed) return undefined;
	return [
		`<sent at="${when(sentAt, zone)}"`,
		...(idle !== undefined && idle >= HOUR ? [` idle="${span(idle)}"`] : []),
		...(changed ? [named] : []),
		"/>",
	].join("");
}

/** The device's attributes as the line has them, each part it knows (` device="computer" host="…" browser="…"`). */
function deviceText({ kind, host, browser }: Device): string {
	const parts = { device: kind, host, browser };
	return Object.entries(parts)
		.filter(([, value]) => value !== null)
		.map(([name, value]) => ` ${name}="${escaped(value!)}"`)
		.join("");
}

/** What line `text` told, or `undefined` for a text that is no line of ours. */
export function toldIn(text: string): Told | undefined {
	if (!LINE.test(text)) return undefined;
	const values = Object.fromEntries([...text.matchAll(ATTRIBUTE)].map(([, name, value]) => [name, unescaped(value!)]));
	const device = {
		kind: (values.device as Kind | undefined) ?? null,
		host: values.host ?? null,
		browser: values.browser ?? null,
	};
	const named = device.kind !== null || device.host !== null || device.browser !== null;
	return { idle: values.idle ?? null, device: named ? device : null };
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

const LINE = /^<sent\b[^>]*\/>$/;
const ATTRIBUTE = / (\w+)="([^"]*)"/g;

/** The device the line among `parts` names, as the line has it; none without one. */
function deviceIn(parts: readonly unknown[]): string | undefined {
	const device = toldOf(parts)?.device;
	return device ? deviceText(device) : undefined;
}

/** What the line among an input's asides `parts` told (`toldIn`); none without one. */
export function toldOf(parts: readonly unknown[]): Told | undefined {
	for (const part of parts) {
		const text = (part as { readonly text?: unknown }).text;
		const told = typeof text === "string" ? toldIn(text) : undefined;
		if (told !== undefined) return told;
	}
	return undefined;
}

// A host name is the device owner's words: a quote in it would end the attribute.
const escaped = (value: string) =>
	value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const unescaped = (value: string) =>
	value.replaceAll("&gt;", ">").replaceAll("&lt;", "<").replaceAll("&quot;", '"').replaceAll("&amp;", "&");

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
