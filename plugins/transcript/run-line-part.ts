// The part for a run's line that `upstream/run-line.patch` adds to Pi Roam: its name and types, copied from there, as the
// release we build against lacks it. Parts are found by name: without the patch nothing places ours, and Pi Roam's own line
// shows. Once a release has the part, import it and delete this file.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { componentOf } from "@earendil-works/pi-roam/v1/web";
import type { ToolCall } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ReactNode, Ref } from "react";

export type RunStep =
	| { readonly kind: "call"; readonly id: string; readonly call: ToolCall; readonly streaming: boolean }
	| { readonly kind: "thought" | "note"; readonly id: string; readonly text: string; readonly streaming: boolean };

export type Run = {
	readonly working: boolean;
	readonly steps: readonly RunStep[];
	readonly startedAt: number | undefined;
	readonly endedAt: number | undefined;
};

export type RunLineProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly run: { subscribe(listener: () => void): () => void; get(): Run };
	/** For our outermost element: the transcript marks answers read by it. */
	readonly root: Ref<HTMLElement>;
	/** Pi Roam's own line. */
	readonly children: ReactNode;
};

export const RunLine: Parameters<typeof componentOf<RunLineProps>>[0] = { name: "pi.transcript.run-line" };
