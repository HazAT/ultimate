// The terminals people opened from a card: what they showed, kept in memory for whoever opened one, and the way to type.
// The program itself is kept by its machine (pi-env's kept terminals), under a scope of our own: Pi Roam's Terminals pane
// and the agents' terminal tools know nothing of it, and it outlives a restart of the server.
import { ChordError, type Ctx, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import type { RemoteTerminal } from "@earendil-works/pi-roam/v1/server";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { READ_BYTES, type TodoId } from "./todo.ts";

export type Terminals = NonNullable<MachineHost["terminals"]>;
export type Size = { readonly cols: number; readonly rows: number };

/** The most that is kept of one terminal's output, in bytes: its end. */
const KEPT_BYTES = 2 * 1024 * 1024;
/** How long a read waits for output, in ms: shorter than any proxy's patience. */
const READ_MS = 20_000;

/** One terminal while the server is attached to it. */
class Shown {
	#chunks: { readonly at: number; readonly bytes: Uint8Array }[] = [];
	#size = 0;
	#waiting = new Set<() => void>();
	/** After its last byte. */
	end = 0;
	ended = false;
	remote: RemoteTerminal | undefined;
	size: Size = { cols: 80, rows: 24 };
	/** When it showed something last, as far as this server saw it. */
	lastAt = Date.now();

	readonly add = (bytes: Uint8Array, at: number): void => {
		// An attachment made anew may send again what is here.
		const fresh = bytes.subarray(Math.max(0, this.end - at));
		if (fresh.length === 0) return;
		const from = Math.max(at, this.end);
		this.#chunks.push({ at: from, bytes: Uint8Array.from(fresh) });
		this.#size += fresh.length;
		this.end = from + fresh.length;
		this.lastAt = Date.now();
		while (this.#size > KEPT_BYTES && this.#chunks.length > 1) this.#size -= this.#chunks.shift()!.bytes.length;
		this.wake();
	};

	wake(): void {
		for (const go of this.#waiting) go();
	}

	/** The output from `from` on, at most `most` bytes, and where it starts: the oldest kept, if that is later. */
	since(from: number, most = READ_BYTES): { from: number; bytes: Uint8Array } {
		const found: Uint8Array[] = [];
		let start: number | undefined;
		let size = 0;
		for (const { at, bytes } of this.#chunks) {
			if (at + bytes.length <= from) continue;
			const part = bytes.subarray(Math.max(0, from - at), Math.max(0, from - at) + most - size);
			start ??= Math.max(at, from);
			found.push(part);
			size += part.length;
			if (size >= most) break;
		}
		return { from: start ?? this.end, bytes: new Uint8Array(Buffer.concat(found)) };
	}

	/** Waits for output after `from`, its end, or `READ_MS`. */
	async until(from: number, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
		if (this.end > from || this.ended) return;
		await new Promise<void>((resolve) => {
			const go = () => {
				clearTimeout(timer);
				this.#waiting.delete(go);
				ctx.abortSignal?.removeEventListener("abort", go);
				resolve();
			};
			const timer = setTimeout(go, READ_MS);
			this.#waiting.add(go);
			ctx.abortSignal?.addEventListener("abort", go, { once: true });
		});
		ctx.abortSignal?.throwIfAborted();
	}
}

/** Every terminal the server is attached to, or was within the last minutes. */
export class ShownTerminals {
	readonly #shown = new Map<TodoId, Shown>();

	of(todo: TodoId): Shown | undefined {
		return this.#shown.get(todo);
	}

	hold(todo: TodoId): Shown {
		const held = this.#shown.get(todo) ?? new Shown();
		this.#shown.set(todo, held);
		return held;
	}

	drop(todo: TodoId): void {
		const held = this.#shown.get(todo);
		this.#shown.delete(todo);
		held?.remote?.detach();
		if (held) held.ended = true;
		held?.wake();
	}

	/** The terminal of `todo` to type into; refused while it opens, and while its machine is away. */
	typing(todo: TodoId): RemoteTerminal {
		const remote = this.#shown.get(todo)?.remote;
		if (remote === undefined) throw away();
		return remote;
	}
}

export const away = () => new ChordError({ code: "unavailable", message: "ask: this terminal isn't there now" });

/** What a kept terminal of ours is marked with on its machine. */
const tagOf = (tag: unknown) => (typeof tag === "object" && tag !== null && "todo" in tag ? tag.todo : undefined);

/** The kept terminal of `todo`; `undefined`: none is there. */
export const keptOf = async (terminals: Terminals, scope: string, todo: TodoId) =>
	(await terminals.list(scope)).find(({ tag }) => tagOf(tag) === todo);

/**
 * Starts `command` as the program of a new kept terminal, and answers its id: it gets exactly this text, and its exit code
 * is the terminal's.
 */
export async function start(
	terminals: Terminals,
	{
		scope,
		todo,
		command,
		folder,
		size,
	}: Record<"scope" | "command" | "folder", string> & { todo: TodoId; size: Size },
): Promise<string> {
	const remote = await terminals.open({
		argv: ["bash", "-lc", command],
		cwd: folder,
		env: { TERM: "xterm-256color", COLORTERM: "truecolor" },
		...size,
		keep: { scope, tag: { todo } },
		// It is attached to by itself, from its first byte on.
		onData: () => {},
	});
	// biome-ignore lint/plugin/silent-catch: the terminal runs on detached; how it ends is read where it is attached again.
	remote.exited.catch(() => {});
	remote.detach();
	// Every kept terminal has one.
	return remote.kept!;
}

/**
 * Attaches to kept terminal `id`, tells `attached`, and answers its exit code once it ended and all its output is here;
 * `null`: it is gone.
 */
export async function follow(
	terminals: Terminals,
	{ scope, id, shown }: { readonly scope: string; readonly id: string; readonly shown: Shown },
	attached: () => void,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<number | null> {
	let remote: RemoteTerminal;
	try {
		remote = await terminals.attach({ scope, id, from: shown.end, onData: shown.add });
	} catch (error) {
		if (codeOf(error) === "ENOENT") return null;
		throw error;
	}
	const leave = () => remote.detach();
	ctx.abortSignal?.addEventListener("abort", leave, { once: true });
	shown.remote = remote;
	// An attachment says how large it is.
	shown.size = { cols: remote.attached!.cols, rows: remote.attached!.rows };
	attached();
	try {
		return await remote.exited;
	} catch (error) {
		// What kept it there died before its program did.
		if (codeOf(error) === "ECONNRESET") return null;
		throw error;
	} finally {
		ctx.abortSignal?.removeEventListener("abort", leave);
		shown.remote = undefined;
	}
}

/** Ends kept terminal `id`; one already gone is no failure. */
export const kill = (terminals: Terminals, scope: string, id: string): Promise<void> =>
	terminals.close(scope, id).catch((error) => {
		if (codeOf(error) !== "ENOENT") throw error;
	});

/** Whether `error` says for certain that no terminal was opened. */
export const isRefusal = (error: unknown): boolean =>
	["not_supported", "ENOENT", "ENOTDIR", "EACCES"].includes(codeOf(error) ?? "");

/** The code of a machine's failure, another process's answer. */
const codeOf = (error: unknown): string | undefined =>
	typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
		? error.code
		: undefined;
