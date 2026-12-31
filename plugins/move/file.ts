// The move file: one project of one Pi, as another Pi takes it. Plain JSON, gzipped, checked whole before anything is
// made of it. Nothing in it is an id of the Pi it came from: people, sessions and things are named, never pointed at.
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import {
	arr,
	bool,
	checkValue,
	EpochMs,
	int,
	invalid,
	lit,
	nul,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { MovedMemory } from "../agent/contract.server.ts";

/** What a file of this version holds; a newer one is refused by name. */
export const FORMAT = "ultimate.move";
export const VERSION = 1;

/** The most a file may hold, unpacked: a file that large takes as much memory to read. */
const MOST = 512 * 1024 * 1024;

/** A model by the names it is known by on every Pi: its id and its provider's name, never the provider's id here. */
export const Model = obj({ model: str({ min: 1 }), provider: str(), thinking: ThinkingLevel });
export type Model = Static<typeof Model>;

/** One thing said, or a tool's call: `who` names the tool, `text` its arguments and `output` what it answered. */
export const Said = obj({
	at: EpochMs,
	kind: oneOf("person", "agent", "message", "note", "step", "document"),
	who: str(),
	text: str(),
	output: str(),
	/** The ids of the pictures shown with it, in `MoveFile.pictures`. */
	pictures: opt(arr(str())),
});
export type Said = Static<typeof Said>;

/** A conversation as the archive keeps it: a session's chat, a helper's, a finished branch's, a document. */
export const Conversation = obj({ title: str(), label: str(), said: arr(Said) });
export type Conversation = Static<typeof Conversation>;

const Check = obj({ command: str({ min: 1 }), minutes: int({ min: 1, max: 600 }) });

/** How the project lands: its Repository settings but the folder, which is this machine's. */
export const Landing = obj({
	target: str({ min: 1 }),
	checks: arr(Check),
	setup: arr(str({ min: 1 })),
	push: str(),
	isolate: bool(),
	preview: str(),
	after: str(),
	files: arr(str({ min: 1 })),
});
export type Landing = Static<typeof Landing>;

/** Where the repository is: its remotes, and the branches here with whether a remote has their commit. */
export const Repository = obj({
	remotes: arr(obj({ name: str(), url: str() })),
	branches: arr(obj({ name: str(), commit: str(), pushed: bool() })),
	landing: union([Landing, nul()]),
});
export type Repository = Static<typeof Repository>;

const Row = union([Model, nul()]);
/** The project's own Model families; `null` where it had none of its own. */
export const Families = obj({
	models: obj({
		ultimate: Row,
		coordinator: Row,
		coordinatorFallback: Row,
		review: Row,
		fast: Row,
		tiny: Row,
		design: Row,
	}),
	speeds: obj({
		ultimate: union([oneOf("fast", "ultrafast"), nul()]),
		coordinator: union([oneOf("fast", "ultrafast"), nul()]),
		coordinatorFallback: union([oneOf("fast", "ultrafast"), nul()]),
		review: union([oneOf("fast", "ultrafast"), nul()]),
		fast: union([oneOf("fast", "ultrafast"), nul()]),
		tiny: union([oneOf("fast", "ultrafast"), nul()]),
		design: union([oneOf("fast", "ultrafast"), nul()]),
	}),
});
export type Families = Static<typeof Families>;

/** An automation as it was defined; the new Pi's @ultimate makes again those still wanted. */
export const Automation = obj({ name: str(), text: str(), schedule: str(), session: str(), state: str() });
export type Automation = Static<typeof Automation>;

export const MoveFile = obj({
	format: lit(FORMAT),
	version: lit(VERSION),
	/** The same file imported again changes nothing: this says it is the same. */
	id: str({ min: 1, max: 100 }),
	at: EpochMs,
	project: str({ min: 1 }),
	/** What the project's @ultimate wrote for the one that goes on there. */
	handoff: str({ min: 1 }),
	/** Who could read the project's chats here when it was exported, by name. */
	readers: arr(str()),
	repository: union([Repository, nul()]),
	memories: arr(MovedMemory),
	specialists: arr(obj({ id: str({ min: 1 }), memories: arr(MovedMemory), model: Row })),
	families: union([Families, nul()]),
	/** What new sessions of the project start on, where it had a setting of its own. */
	sessions: Row,
	automations: arr(Automation),
	/** Open goals, in words: the new Pi's @ultimate proposes again what is still wanted. */
	goals: arr(str()),
	conversations: arr(Conversation),
	/** The chats' pictures, each once, base64: as they were, as nothing masks a secret in a picture. */
	pictures: arr(obj({ id: str({ min: 1 }), type: str(), data: str() })),
	/** What stayed behind, and why, a line each. */
	left: arr(str()),
	/** What was open when it was exported: questions, to-dos. */
	open: arr(str()),
	/** For a version that adds something, read by none of this one. */
	more: opt(obj({})),
});
export type MoveFile = Static<typeof MoveFile>;

/** Writes `move` to `path`, for the owner alone, whole or not at all. */
export function written(path: string, move: MoveFile): number {
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	// A folder that was there already may have let others in.
	chmodSync(dirname(path), 0o700);
	const bytes = gzipSync(JSON.stringify(move));
	const part = `${path}.part`;
	rmSync(part, { force: true });
	// A new file of the owner's alone, never one that was there, nor where a link leads.
	writeFileSync(part, bytes, { mode: 0o600, flag: "wx" });
	renameSync(part, path);
	return bytes.length;
}

const broken = (why: string) =>
	invalid(
		"args",
		`move: ${why}. Nothing was changed. Export the project again on the Pi it is on, and upload that file`,
	);

/** The file at `path`, refused whole where any part of it is broken. */
export function readMove(path: string): MoveFile {
	let text: string;
	try {
		text = gunzipSync(readFileSync(path), { maxOutputLength: MOST }).toString("utf8");
	} catch (error) {
		throw broken(`${path} is no whole move file (${error instanceof Error ? error.message : String(error)})`);
	}
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw broken(`${path} has broken JSON in it`);
	}
	const head = value as { format?: unknown; version?: unknown };
	if (head?.format !== FORMAT) throw broken(`${path} is no move file of Ultimate`);
	if (typeof head.version === "number" && head.version > VERSION)
		throw invalid(
			"args",
			`move: ${path} is of a newer version (${head.version}) than this Pi reads (${VERSION}). Nothing was changed. Update Ultimate here first`,
		);
	const why = checkValue(MoveFile, value);
	if (why !== undefined) throw broken(`${path} has a broken part: ${why}`);
	return value as MoveFile;
}
