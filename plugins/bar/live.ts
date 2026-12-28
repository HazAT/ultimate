// Every session there is now, with the project it is in and how many of its conversations have a run, as Pi Roam's own
// lists know it: a session moved into another project counts there, and one whose process died has no run.
import {
	arr,
	BACKGROUND_CONTEXT,
	type Context,
	type FacetHost,
	type FollowAttachment,
	type FollowObserver,
	int,
	isChordError,
	Locate,
	type LocateAnswer,
	NOT_ASKED,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	SelectionList,
	SessionId,
	type Static,
	sessionOf,
	sleep,
	str,
	type WorkspaceId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ServerRuntime, serveSelections } from "@earendil-works/pi-roam/v1/server";
import { type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { unlessEnded } from "../shared/errors.ts";
import { followEach } from "../shared/follow-each.ts";
import { barPlugin } from "./plugin.ts";

const LiveSession = obj({ session: SessionId, project: str(), busy: int() });
type LiveSession = Static<typeof LiveSession>;

/** Server code only: it asks nobody who they are. */
export const Live = barPlugin.local("live", { version: 1, params: {}, members: { sessions: arr(LiveSession) } });

const Sessions = barPlugin.selection("sessions", { kinds: [SessionWorkspace], depth: "everything", sort: [] });

export function serveLive(host: FacetHost<PiRoamPrincipal>): void {
	serveSelections(host, [Sessions]);
	host.serve(Live, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		return {
			sessions: self.follow<LiveSession[]>((observer, ctx) => followLive(runtime.value.host, observer, ctx)),
		};
	});
}

/** The nearest project on `answer`'s path; `""`: none. */
export const projectOn = (answer: LocateAnswer | undefined): string =>
	(answer?.kind === "ready" ? answer.path : []).findLast(({ kind }) => kind === Project.name)?.workspace ?? "";

async function followLive(
	host: ServerRuntime["host"],
	observer: FollowObserver<unknown>,
	context: Context,
): Promise<FollowAttachment<LiveSession[]>> {
	const { context: own, cancel } = withCancel(context);
	const first = Promise.withResolvers<LiveSession[]>();
	own.abortSignal?.addEventListener("abort", () => first.reject(own.abortSignal?.reason), { once: true });
	let rows: readonly Row[] = [];
	let known: { readonly answers: ReadonlyMap<WorkspaceId, LocateAnswer | undefined>; readonly answered: boolean };
	const tell = () => {
		if (!known.answered || own.abortSignal?.aborted) return;
		const value = rows.map(({ session, parent, busy }) => ({
			session,
			project: projectOn(known.answers.get(parent)),
			busy,
		}));
		first.resolve(value);
		observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, own);
	};
	const places = followEach<WorkspaceId, LocateAnswer>(
		(workspace, ctx) => {
			const held = host.hold(Locate, { ...NOT_ASKED, workspace }, ctx);
			return { value: held.located, release: () => held.release() };
		},
		(answers, answered) => {
			known = { answers, answered };
			tell();
		},
		own,
	);
	void followRows(
		host,
		(found) => {
			rows = found;
			places.sync(new Set(rows.map(({ parent }) => parent)));
			tell();
		},
		own,
	);
	return {
		value: await first.promise,
		detach: () => {
			places.stop();
			cancel();
		},
	};
}

type Row = { readonly session: SessionId; readonly parent: WorkspaceId; readonly busy: number };

/** Follows the whole list until `context` ends; while it fails, what it said last stays. */
async function followRows(host: ServerRuntime["host"], tell: (rows: Row[]) => void, context: Context): Promise<void> {
	for (let delay = 1_000; ; delay = Math.min(delay * 2, 60_000)) {
		try {
			await host.root(async (root) => {
				const held = await root.get(SelectionList, {
					screen: barPlugin.name,
					selection: Sessions.name,
					workspace: PI_WORKSPACE,
				});
				const take = ({ rows, moreAfter }: typeof held.list.value) => {
					// A list comes in pages: half of it would let sessions seem gone.
					if (moreAfter)
						return void held
							.more(root)
							.catch((error) => reportError("bar: the next page of sessions", error, root));
					tell(
						rows.map(({ row, parent, summary }) => ({
							session: sessionOf(row as WorkspaceId),
							parent,
							// Its kind's own summary.
							busy: (summary as SessionSummary | null)?.busy ?? 0,
						})),
					);
				};
				const watch = await held.list.watch(root);
				take(watch.value);
				watch.start(async (call) => {
					if (call.kind === "value") take(call.value);
				});
				await watch.closed;
			}, context);
		} catch (error) {
			// At a start the list may not be registered yet.
			if (!context.abortSignal?.aborted && !isChordError(error, "forbidden"))
				reportError("bar: the sessions there are", error, BACKGROUND_CONTEXT);
		}
		if (context.abortSignal?.aborted) return;
		await sleep(delay, context).catch(unlessEnded(context));
		if (context.abortSignal?.aborted) return;
	}
}
