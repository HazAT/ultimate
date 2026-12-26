// What a card's fields hold in this page alone: the files on their way up, each a chip among the words typed, and an answer
// sent before they had all arrived. A file that has arrived is a mention in the draft like any other (`draft.ts`). A new
// load of the page ends the uploads, as in Pi Roam's own message box.
import type { ComposerValue } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { MentionChip } from "@earendil-works/pi-roam/v1/web/mentions";
import type { AttachReport, UploadFailure } from "@earendil-works/pi-roam/v1/web/transcript";
import { useSyncExternalStore } from "react";
import type { AskId, Draft } from "./contract.ts";
import { type Mention, partsOf, type Said } from "./said.ts";

/** A file from this browser that hasn't arrived yet; `label`: its name. */
type FileChip = { readonly kind: "upload"; readonly id: string; readonly label: string };
export type Chip = MentionChip | FileChip;
export type Typed = ComposerValue<Chip>;

/**
 * The largest file, as Pi Roam's message box takes it with the patch large-attachments (`upstream/README.md`). No contract tells a plugin
 * that box's own limit; without the patch it is 25 MB, and Pi Roam ends an upload of ours after 5 minutes.
 */
export const FILE_MAX_MB = 500;

type Upload = {
	readonly chip: FileChip;
	readonly field: string;
	/** Let go once it arrived. */
	file: File | undefined;
	abort: AbortController | undefined;
	/** How much of it is up, from 0 to 1. */
	sent: number;
	failed: UploadFailure | undefined;
	/** What its chip became: Undo in the field may bring the chip back. */
	landed: MentionChip | undefined;
};
type Failed = { readonly name: string; readonly why: UploadFailure };
/**
 * An answer that goes once its files are there: `draft` as it was when Send was pressed, `now`: without a moment to undo.
 * `sending`: it is on its way to the server.
 */
export type Waiting = {
	readonly session: SessionId;
	readonly now: boolean;
	readonly draft: Draft;
	readonly sending?: true;
};

export const isMention = (part: Typed[number]): part is MentionChip =>
	typeof part !== "string" && part.kind === "mention";

/** The words of `value`; a file on its way is none. */
export function saidOf(value: Typed): Said {
	let text = "";
	const mentions: Mention[] = [];
	for (const part of value) {
		if (typeof part === "string") text += part;
		else if (isMention(part)) {
			const { type, subject, label } = part;
			const at = text.length;
			text += `@${label}`;
			mentions.push({ type, subject, label, at, end: text.length });
		}
	}
	return mentions.length === 0 ? { text } : { text, mentions };
}

/** A mention as the field holds it. */
export const chipOf = ({ type, subject, label }: Pick<Mention, "type" | "subject" | "label">): MentionChip => ({
	kind: "mention",
	id: crypto.randomUUID(),
	type,
	subject,
	label,
});

const same = (a: Said, b: Said) =>
	a.text === b.text && JSON.stringify(a.mentions ?? []) === JSON.stringify(b.mentions ?? []);

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => void listeners.delete(listener);
};
const cards = new Map<AskId, CardFiles>();
let waiting: readonly (Waiting & { readonly ask: AskId })[] = [];

export type CardFiles = ReturnType<typeof cardFiles>;

function cardFiles(ask: AskId) {
	const uploads = new Map<string, Upload>();
	const fields = new Map<string, { value: Typed; keep: (said: Said) => void }>();
	/** How files go up, by the component that found out: a card may show twice. */
	const offers = new Map<object, AttachReport>();
	let tooLarge: readonly string[] = [];
	let waits: Waiting | undefined;
	let unsent = false;
	let version = {};
	const changed = () => {
		version = {};
		for (const listener of listeners) listener();
	};
	const setWaits = (next: Waiting | undefined) => {
		waits = next;
		waiting = [...waiting.filter((each) => each.ask !== ask), ...(next === undefined ? [] : [{ ...next, ask }])];
	};
	/** Of several, one that works; `undefined`: not known yet. */
	const offer = () => {
		const all = [...offers.values()];
		return all.find(({ kind }) => kind === "attach") ?? all.find(({ kind }) => kind === "none");
	};
	const land = (upload: Upload, mention: MentionChip) => {
		upload.landed = mention;
		upload.file = undefined;
		const field = fields.get(upload.field);
		if (field === undefined) return;
		field.value = field.value.map((part) =>
			typeof part !== "string" && part.id === upload.chip.id ? mention : part,
		);
		field.keep(saidOf(field.value));
	};
	const start = async (upload: Upload) => {
		const through = offer();
		const { file } = upload;
		if (through === undefined || through.kind === "loading" || file === undefined) return;
		if (upload.abort !== undefined || upload.failed !== undefined) return;
		if (through.kind === "none") {
			upload.failed = through.why;
			return changed();
		}
		const abort = new AbortController();
		upload.abort = abort;
		const progress = (sent: number) => {
			upload.sent = file.size === 0 ? 1 : sent / file.size;
			changed();
		};
		const ended = await through.attach
			.upload(file, progress, abort.signal)
			.catch((error: unknown) => ({ kind: "failed" as const, why: String(error) }));
		if (abort.signal.aborted) return;
		upload.abort = undefined;
		if (ended.kind === "failed") upload.failed = ended.why;
		else land(upload, { ...ended.mention, id: crypto.randomUUID() });
		changed();
	};
	const startAll = () => {
		for (const upload of uploads.values()) void start(upload);
	};
	const underWay = (used: readonly string[]) =>
		[...uploads.values()].filter(({ field, landed }) => landed === undefined && used.includes(field));
	return {
		version: () => version,
		upload: (id: string) => uploads.get(id),
		tooLarge: () => tooLarge,
		waits: () => waits,
		/** Whether an answer that waited for its files could not be sent. */
		unsent: () => unsent,
		/** Whether files can go up from here, as far as is known. */
		takes: () => offer()?.kind !== "none",
		/** Whether a file of `field` hasn't arrived, on its way or failed. */
		holds: (field: string) => underWay([field]).length > 0,
		/** Whether one of the fields `used` still waits for a file. */
		busy: (used: readonly string[]) => underWay(used).some(({ failed }) => failed === undefined),
		failed: (used: readonly string[]): readonly Failed[] =>
			underWay(used).flatMap(({ chip, failed }) =>
				failed === undefined ? [] : [{ name: chip.label, why: failed }],
			),
		offer: (from: object, report: AttachReport | undefined) => {
			if (report === undefined) offers.delete(from);
			else offers.set(from, report);
			startAll();
			changed();
		},
		/** What `field` shows for the draft's words: this page's own value, unless they changed elsewhere. */
		shown: (field: string, said: Said): Typed => {
			const here = fields.get(field);
			// An answer that waits stays as it was sent, whatever another device writes meanwhile.
			if (here !== undefined && (waits !== undefined || same(saidOf(here.value), said))) return here.value;
			const words = partsOf(said).map((part) => (typeof part === "string" ? part : chipOf(part)));
			const files = (here?.value ?? []).filter((part) => typeof part !== "string" && part.kind === "upload");
			const value = [...words, ...files];
			fields.set(field, { value, keep: here?.keep ?? (() => {}) });
			return value;
		},
		/** The words of `field` in this page, files that arrived among them. */
		said: (field: string): Said | undefined => {
			const here = fields.get(field);
			return here && saidOf(here.value);
		},
		/** Takes what was typed; `keep` puts its words into the draft, also later, when a file has arrived. */
		edit: (field: string, typed: Typed, keep: (said: Said) => void) => {
			const value = typed.flatMap((part): Typed => {
				if (typeof part === "string" || isMention(part)) return [part];
				const upload = uploads.get(part.id);
				return upload === undefined ? [] : [upload.landed ?? part];
			});
			fields.set(field, { value, keep });
			for (const [id, upload] of uploads) {
				if (upload.field !== field || upload.landed !== undefined) continue;
				if (value.some((part) => typeof part !== "string" && part.id === id)) continue;
				upload.abort?.abort();
				uploads.delete(id);
			}
			keep(saidOf(value));
			changed();
		},
		/** Sends `files` up; their chips, for `field`. */
		add: (field: string, files: readonly File[]): FileChip[] => {
			const fit = files.filter(({ size }) => size <= FILE_MAX_MB * 1024 * 1024);
			tooLarge = files.filter((file) => !fit.includes(file)).map(({ name }) => name);
			const added = fit.map((file): Upload => {
				const chip = { kind: "upload" as const, id: crypto.randomUUID(), label: file.name };
				return { chip, field, file, abort: undefined, sent: 0, failed: undefined, landed: undefined };
			});
			for (const upload of added) uploads.set(upload.chip.id, upload);
			startAll();
			changed();
			return added.map(({ chip }) => chip);
		},
		/** Empties `field`, its uploads ended. */
		clear: (field: string) => {
			for (const [id, upload] of uploads) {
				if (upload.field !== field) continue;
				upload.abort?.abort();
				uploads.delete(id);
			}
			fields.delete(field);
			changed();
		},
		retry: () => {
			for (const upload of uploads.values()) upload.failed = undefined;
			startAll();
			changed();
		},
		/** Has the answer wait for its files, or no longer. */
		wait: (next: Waiting | undefined, failed = false) => {
			unsent = failed;
			setWaits(next);
			changed();
		},
		/** The card is done with: ends every upload. */
		drop: () => {
			for (const { abort } of uploads.values()) abort?.abort();
			uploads.clear();
			fields.clear();
			tooLarge = [];
			unsent = false;
			setWaits(undefined);
			changed();
		},
	};
}

function filesOf(ask: AskId): CardFiles {
	const files = cards.get(ask) ?? cardFiles(ask);
	cards.set(ask, files);
	return files;
}

/** The files of question `ask`'s card; draws anew with each change of them. */
export function useFiles(ask: AskId): CardFiles {
	const files = filesOf(ask);
	useSyncExternalStore(subscribe, files.version);
	return files;
}

/** The answers that wait for their files, of every card. */
export const useWaiting = () => useSyncExternalStore(subscribe, () => waiting);
