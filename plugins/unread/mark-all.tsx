// "Mark everything as read": the command, its question, and the row in Preferences that has it ask again.
import {
	NO_TIME,
	PI_WORKSPACE,
	Request,
	type RequestId,
	RequestInbox,
	SelectionList,
} from "@earendil-works/pi-roam/v1";
import type { SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import {
	CheckRow,
	ConfirmSheet,
	ErrorLine,
	RowList,
	SwitchRow,
	useAction,
	useCommand,
	useHeld,
	useHeldEach,
	useKeyMatch,
	useMessages,
	useRolePlaces,
} from "@earendil-works/pi-roam/v1/web";
import { type PreferenceControlProps, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isToRead } from "../automations/contract.web.ts";
import { AskFirst, UnreadSessions } from "./contract.ts";
import { messages } from "./messages.ts";
import { unreadPlugin } from "./plugin.ts";
import { ALL_READ, MarkAllRead, useMarked, useReadTo } from "./read.ts";

export function MarkAll() {
	const { t } = useMessages(messages);
	const [asks, setAsks] = usePreference(AskFirst);
	const [now, setNow] = useState<"rests" | "asks" | "reads">("rests");
	const [never, setNever] = useState(false);
	const start = () => {
		setNever(false);
		setNow(asks ? "asks" : "reads");
	};
	useCommand(MarkAllRead, start);
	useKeyInField(start);
	const done = useCallback(() => {
		setNow("rests");
		window.dispatchEvent(new Event(ALL_READ));
	}, []);
	if (now === "reads") return <Reading onDone={done} />;
	if (now === "rests") return null;
	return (
		<ConfirmSheet
			act={t("markAllAct")}
			danger={false}
			data={{ "data-ultimate-mark-all": "" }}
			onClose={() => setNow((before) => (before === "asks" ? "rests" : before))}
			onConfirm={async (ctx) => {
				if (never) await setAsks(false, ctx);
				setNow("reads");
			}}
			text={t("markAllText")}
			title={t("markAllAsk")}
		>
			<RowList>
				<CheckRow
					checked={never}
					data={{ "data-ultimate-never-ask": "" }}
					description={t("neverAskLine")}
					label={t("neverAsk")}
					onChange={setNever}
				/>
			</RowList>
		</ConfirmSheet>
	);
}

/**
 * Runs `start` for the command's key while a text field has the focus: Pi Roam leaves a key without Ctrl or Alt to the
 * field, and the message box has the focus nearly always.
 */
function useKeyInField(start: () => void): void {
	const matches = useKeyMatch(MarkAllRead);
	const latest = useRef(start);
	latest.current = start;
	useEffect(() => {
		const listen = (event: KeyboardEvent) => {
			// A browser that fills in a field sends a keydown without a key.
			if (!event.key || event.defaultPrevented || event.isComposing || !matches(event)) return;
			// A dialog's keys are its own.
			for (const dialog of document.querySelectorAll('[role="dialog"]')) if (dialog.checkVisibility()) return;
			event.preventDefault();
			latest.current();
		};
		// Before Pi Roam's dispatcher, which listens on the window and leaves a handled key alone.
		document.addEventListener("keydown", listen);
		return () => document.removeEventListener("keydown", listen);
	}, [matches]);
}

const LIST = ["list"] as const;
/** The longest it goes on, in ms: something may refuse to be read. */
const LONGEST = 10_000;

/** Marks what is unread as read until nothing is, a page of sessions at a time. */
function Reading({ onDone }: { readonly onDone: () => void }) {
	const { marked, see } = useMarked();
	const readTo = useReadTo();
	const held = useRolePlaces(PI_WORKSPACE, { containers: true });
	// A list is given only to who is present at its top: a guest of one project isn't at Global.
	const tops = useMemo(() => {
		const places = held.kind === "ready" ? held.rows : [];
		const known = new Set(places.map(({ workspace }) => workspace));
		return places.filter(
			({ workspace, path }) => !path.some((up) => up.workspace !== workspace && known.has(up.workspace)),
		);
	}, [held]);
	const lists = useHeldEach(
		SelectionList,
		tops.map(({ workspace }) => ({ workspace, selection: UnreadSessions.name, screen: unreadPlugin.name })),
		LIST,
	);
	const rows = lists.flatMap((list) => (list.kind === "ready" ? list.held.data.list.rows : []));
	const left = rows.map(({ row }) => row).join();
	const ids = marked?.map(({ id }) => id).join();
	// biome-ignore lint/correctness/useExhaustiveDependencies: `left` is `rows` by value.
	useEffect(() => {
		for (const { row, summary } of rows)
			readTo(row as Parameters<typeof readTo>[0], (summary as SessionSummary | null)?.answeredAt ?? NO_TIME);
	}, [left, readTo]);
	useEffect(() => {
		if (ids) see(ids.split(","));
	}, [ids, see]);
	const news = useNews();
	const isDone =
		news?.length === 0 &&
		ids === "" &&
		left === "" &&
		held.kind !== "loading" &&
		lists.every(({ kind }) => kind !== "loading");
	useEffect(() => {
		const timer = setTimeout(onDone, isDone ? 0 : LONGEST);
		return () => clearTimeout(timer);
	}, [isDone, onDone]);
	return news?.map((request) => <SeenNews key={request} request={request} />);
}

const REVISION = ["revision"] as const;
/** The cards in the reader's Inbox that are only to read; `undefined` until they are known. */
function useNews(): readonly RequestId[] | undefined {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	const [news, setNews] = useState<readonly RequestId[]>();
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision is what asks for the page again.
	useEffect(() => {
		if (held === undefined) return;
		let shown = true;
		void overlap((ctx) => held.plain.actionablePage({ limit: 100 }, ctx)).then((page) => {
			if (shown && page.kind === "done") setNews(page.value.rows.filter(isToRead).map(({ request }) => request));
		});
		return () => {
			shown = false;
		};
	}, [held, revision, overlap]);
	return news;
}

const NOTHING = [] as const;
/** Says of one of them that its reader has seen it. */
function SeenNews({ request }: { readonly request: RequestId }) {
	const hold = useHeld(Request, { request }, NOTHING);
	const respond = hold.kind === "ready" ? hold.held.can.respond : undefined;
	const { overlap } = useAction(respond);
	useEffect(() => {
		if (respond !== undefined) void overlap((ctx) => respond.answer({ answer: { act: "seen" } }, ctx));
	}, [respond, overlap]);
	return null;
}

export function AskFirstRow({ label, description }: PreferenceControlProps) {
	const [asks, set] = usePreference(AskFirst);
	const action = useAction();
	return (
		<>
			<SwitchRow
				checked={asks}
				data={{ "data-ultimate-ask-first": String(asks) }}
				description={description}
				disabled={action.pending}
				label={label}
				onChange={(next) => void action.run((ctx) => set(next, ctx))}
			/>
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}
