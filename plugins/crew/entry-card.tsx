// The card a chat starts with where it is no coordinator's: @ultimate's own, a side chat beside @ultimate or beside the
// Ultimate above all projects, and a specialist's chat. Who one talks to, what it was given (as the handoff card shows it), and where work goes.
// Pi Roam's transcript has no part for the start of a conversation, only its line "Start of conversation": so the card is
// put on the page right after that line, in the pane of the session's main conversation, and `entry-card.css` hides the
// line while it stands.
// Where a name here changes, or this fails, Pi Roam's line stays.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { createPortal, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useEffect, useState } from "react";
import { SideSign, StartCard, UltimateSign, useIsUltimate, Wordmark } from "../branches/contract.web.ts";
import { Guard } from "../shared/guard.tsx";
import { HUE, SpecialistSign, useSpecialistOf } from "../specialists/contract.web.ts";
import "./entry-card.css";
import { messages } from "./messages.ts";
import { type Beside, useBeside, useUltimate } from "./side-view.tsx";

/** Pi Roam's line at the start of a conversation, in a session's view: in the coding app, elsewhere in Pi Roam's own. */
const EDGE = ["[data-coding-session]", "[data-transcript-session]"]
	.map((view) => `${view} [data-transcript-edge="start"]`)
	.join(", ");
/** Of the session's main conversation: on a desktop in the chat's pane, not a helper's beside it; a phone has one alone. */
const isMain = (edge: Element) => edge.closest("[data-pane-body]")?.matches('[data-pane="transcript"]') ?? true;
const sessionOf = (edge: Element) => {
	const view = edge.closest<HTMLElement>("[data-coding-session], [data-transcript-session]");
	return (view?.dataset.codingSession ?? view?.dataset.transcriptSession) as SessionId | undefined;
};
const PLACE = "data-ultimate-entry-place";

/** Whether an edge may have come, gone or changed: not so with each word of an answer, which changes a text alone. */
const concerns = ({ type, addedNodes, removedNodes }: MutationRecord) =>
	type === "attributes" ||
	[...addedNodes, ...removedNodes].some(
		(node) =>
			node instanceof Element &&
			(node.matches("[data-row-key], [data-transcript-edge]") ||
				node.querySelector("[data-transcript-edge]") !== null),
	);

type Placed = { readonly id: string; readonly place: Element; readonly session: SessionId };
let ids = 0;

/** Each start of a conversation on the page, with a place for its card right after it. */
export function EntryCards() {
	const [placed, setPlaced] = useState<readonly Placed[]>([]);
	useEffect(() => {
		const places = new Map<Element, Placed>();
		const look = () => {
			let changed = false;
			const edges = new Set([...document.querySelectorAll(EDGE)].filter(isMain));
			for (const edge of edges) {
				const session = sessionOf(edge);
				const known = places.get(edge);
				if (known !== undefined && known.session === session && known.place.isConnected) continue;
				known?.place.remove();
				if (session === undefined) continue;
				const place = document.createElement("div");
				place.setAttribute(PLACE, "");
				edge.after(place);
				places.set(edge, { id: String(ids++), place, session });
				changed = true;
			}
			for (const [edge, { place }] of places)
				if (!edges.has(edge)) {
					place.remove();
					places.delete(edge);
					changed = true;
				}
			if (changed) setPlaced([...places.values()]);
		};
		const rows = new MutationObserver((changes) => {
			if (changes.some(concerns)) look();
		});
		// The edge says another state by its attribute, without being drawn anew.
		rows.observe(document.body, { childList: true, subtree: true, attributeFilter: ["data-transcript-edge"] });
		look();
		return () => {
			rows.disconnect();
			for (const { place } of places.values()) place.remove();
		};
	}, []);
	return placed.map(({ id, place, session }) =>
		createPortal(
			<Guard fallback={null} what="the card a chat starts with">
				<EntryCard session={session} />
			</Guard>,
			place,
			id,
		),
	);
}

function EntryCard({ session }: { readonly session: SessionId }) {
	const main = useMainConversation(session);
	const beside = useBeside(session);
	const specialist = useSpecialistOf(session);
	const isUltimate = useIsUltimate(session);
	const project = useUltimate(session);
	if (main.kind !== "ready") return null;
	if (isUltimate === true && project !== undefined)
		return <OfUltimate conversation={main.main} global={project !== session} session={session} />;
	if (typeof specialist === "object" && specialist.is !== null)
		return <OfSpecialist conversation={main.main} session={session} specialist={specialist.is} />;
	return typeof beside === "object" ? <OfSide beside={beside} conversation={main.main} session={session} /> : null;
}

type Chat = { readonly session: SessionId; readonly conversation: ConversationKey };

function OfSide({ session, conversation, beside }: Chat & { readonly beside: Beside }) {
	const { t } = useMessages(messages);
	const pi = beside.kind === "pi";
	return (
		<StartCard
			about={
				pi ? (
					<>
						<p>{t("entryPi")}</p>
						<p>{t("entryPiUp")}</p>
					</>
				) : (
					<>
						<p>{t("entrySide")}</p>
						<p>
							{t("entrySideUp")} <Key>{t("handOff")}</Key>, {t("belowBox")}, {t("entrySideKey")}
						</p>
					</>
				)
			}
			conversation={conversation}
			data={{ "data-ultimate-entry": beside.kind }}
			head={
				<Head
					sign={<SideSign />}
					what={
						<>
							{t("beside")} {pi ? <Wordmark /> : "@ultimate"}
						</>
					}
				>
					{t("sideChat")}
				</Head>
			}
			session={session}
			way={{
				label: t(pi ? "openGlobal" : "openUltimate"),
				target: { kind: "workspace", workspace: beside.ultimate },
			}}
		/>
	);
}

/** @ultimate's own chat, a project's or the one above all projects. */
function OfUltimate({ session, conversation, global }: Chat & { readonly global: boolean }) {
	const { t } = useMessages(messages);
	return (
		<StartCard
			about={
				global ? (
					<>
						<p>{t("entryGlobal")}</p>
						<p>{t("entryGlobalHow")}</p>
					</>
				) : (
					<>
						<p>{t("entryUltimate")}</p>
						<p>{t("entryUltimateHow")}</p>
					</>
				)
			}
			conversation={conversation}
			data={{ "data-ultimate-entry": global ? "global" : "ultimate" }}
			head={
				<Head sign={<UltimateSign />} what={t(global ? "aboveAll" : "thisProject")}>
					<Wordmark />
				</Head>
			}
			own
			session={session}
		/>
	);
}

type Is = NonNullable<Exclude<ReturnType<typeof useSpecialistOf>, "loading" | undefined>["is"]>;

function OfSpecialist({ session, conversation, specialist }: Chat & { readonly specialist: Is }) {
	const { t } = useMessages(messages);
	return (
		<StartCard
			about={
				<>
					<p>{specialist.description}</p>
					<p>
						{t("entrySpecialistUp")} <Key>{t("askToBuild")}</Key>, {t("belowBox")}.
					</p>
				</>
			}
			conversation={conversation}
			data={{ "data-ultimate-entry": "specialist" }}
			head={
				<Head sign={<SpecialistSign sign={specialist.sign} />} what={t("specialist")}>
					{specialist.name}
				</Head>
			}
			hue={HUE}
			session={session}
		/>
	);
}

/** Its sign and name, then what it is beside or what it is. */
function Head({
	sign,
	children,
	what,
}: {
	readonly sign: ReactNode;
	readonly children: ReactNode;
	readonly what: ReactNode;
}) {
	return (
		<span data-ultimate-entry-head="">
			{sign}
			<span data-ultimate-entry-name="">{children}</span>
			<span data-ultimate-entry-what="">· {what}</span>
		</span>
	);
}

/** A key's name, as it stands below the message box. */
const Key = ({ children }: { readonly children: ReactNode }) => <strong data-ultimate-entry-key="">{children}</strong>;
