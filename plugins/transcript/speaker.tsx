// Who is speaking, above each turn of an agent: its tile, its name in its colour, its role. As the sidebar and the tabs name it.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ReactNode } from "react";
import {
	CoordinatorSign,
	hueClass,
	Label,
	SideSign,
	Sign,
	UltimateName,
	useBranchOf,
	useUltimateOf,
} from "../branches/contract.web.ts";
import { signOf, useBeside, useTask } from "../crew/contract.web.ts";
import { unmarked } from "../shared/first-words.ts";
import { HUE, SpecialistSign, useSpecialistOf } from "../specialists/contract.web.ts";
import { Threads } from "../threads/contract.ts";
import { messages } from "./messages.ts";
import styles from "./speaker.module.css";
import type { TurnHeadProps } from "./turn-head-part.ts";

const MAIN = ["main"] as const;
const AGENTS = ["subagents", "archivedSubagents"] as const;
const THREADS = ["threads"] as const;

/** In a chat it stands above each turn, so it asks for no more than who the main agent is: the lists of helpers change all the time. */
export function Speaker({ session, conversation, after }: TurnHeadProps) {
	const agent = useSessionAgent(session, MAIN);
	if (agent.kind === "loading") return <Unknown />;
	if (agent.kind !== "ready") return null;
	const { main } = agent.held.data;
	// A fork's history up to its first own entry, which its key names, is the main agent's.
	if (conversation === main || after === undefined || after < Number(conversation)) return <Main session={session} />;
	return <Other conversation={conversation} session={session} />;
}

/** Whoever speaks in a conversation beside the main one: a helper, or the agent itself in a thread. */
function Other({ session, conversation }: Pick<TurnHeadProps, "session" | "conversation">) {
	const { t } = useMessages(messages);
	const agent = useSessionAgent(session, AGENTS);
	const threads = useHeld(Threads, { session }, THREADS);
	if (agent.kind === "loading") return <Unknown />;
	if (agent.kind !== "ready") return null;
	const { subagents, archivedSubagents } = agent.held.data;
	const helper = [...subagents.rows, ...archivedSubagents.rows].find((row) => row.conversation === conversation);
	if (helper !== undefined) return <Helper helper={helper} session={session} />;
	if (threads.kind === "loading") return <Unknown />;
	const isThread =
		threads.kind === "ready" && threads.held.data.threads.some((each) => each.conversation === conversation);
	return isThread ? <Main role={t("thread")} session={session} /> : null;
}

const INFO = ["info"] as const;

/** The session's own agent. `role`: what it is here, in place of what it is in its project. */
function Main({ session, role }: { readonly session: SessionId; readonly role?: string }) {
	const { t } = useMessages(messages);
	const ultimate = useUltimateOf(session);
	const branch = useBranchOf(session, session);
	const specialist = useSpecialistOf(session);
	const hold = useWorkspace(session, INFO);
	const title = hold.kind === "ready" ? unmarked(hold.held.data.info.name) : "";
	if (ultimate !== false && ultimate !== "loading")
		return (
			<Line kind="ultimate" name="Ultimate" role={role} stacked={ultimate !== null}>
				<span className={styles.name}>
					<UltimateName project={ultimate} stacked />
				</span>
			</Line>
		);
	if (ultimate === "loading" || branch === "loading" || specialist === "loading" || hold.kind === "loading")
		return <Unknown />;
	if (branch !== undefined)
		return (
			<Line
				kind="coordinator"
				name={branch.topic || title}
				role={role ?? t("coordinator")}
				sign={<CoordinatorSign hue={branch.hue} />}
			>
				{branch.topic === "" ? undefined : <Label {...branch} />}
			</Line>
		);
	if (specialist !== undefined)
		return (
			<Line
				kind="specialist"
				name={specialist.is?.name ?? specialist.id}
				role={role}
				sign={<SpecialistSign sign={specialist.is?.sign} />}
			/>
		);
	return title === "" ? null : <Session role={role} session={session} title={title} />;
}

/** A session a person started: beside an Ultimate it is a side chat, with @ultimate's tile in grey. */
function Session({
	session,
	title,
	role,
}: {
	readonly session: SessionId;
	readonly title: string;
	readonly role?: string;
}) {
	const { t } = useMessages(messages);
	const beside = useBeside(session);
	if (beside === "loading") return <Unknown />;
	return beside === undefined ? (
		<Line kind="session" name={title} role={role} />
	) : (
		<Line kind="session" name={title} role={role ?? t("sideChat")} sign={<SideSign />} />
	);
}

function Helper({ session, helper }: { readonly session: SessionId; readonly helper: SubagentRow }) {
	const task = useTask({ session, conversation: helper.conversation });
	const role = task?.role;
	const RoleSign = signOf(role);
	return (
		<Line
			kind="helper"
			name={helper.name}
			role={role === helper.name ? undefined : role}
			// Empty until its role is known: a sign that changes catches the eye.
			sign={<Sign>{task === undefined ? null : <RoleSign />}</Sign>}
		/>
	);
}

/** Keeps the line's place until it is known who speaks, so that no wrong name shows and nothing moves. */
const Unknown = () => <div className={styles.line} data-ultimate-speaker="" />;

type LineProps = {
	readonly kind: "ultimate" | "coordinator" | "helper" | "specialist" | "session";
	readonly sign?: ReactNode;
	readonly name: string;
	readonly role: string | undefined;
	/** In place of the name: a branch's label, Ultimate's sign and name. */
	readonly children?: ReactNode;
	/** Two lines high: a project's @ultimate, its project's name above the wordmark. */
	readonly stacked?: boolean;
};

function Line({ kind, sign, name, role, children, stacked }: LineProps) {
	return (
		<div
			className={kind === "specialist" ? `${styles.line} ${hueClass}` : styles.line}
			data-hue={kind === "specialist" ? HUE : undefined}
			data-stacked={stacked || undefined}
			data-ultimate-speaker={kind}
		>
			{sign}
			{children ?? (
				<span className={styles.name} title={name}>
					{name}
				</span>
			)}
			{role === undefined ? null : <span className={styles.role}>{role}</span>}
		</div>
	);
}
