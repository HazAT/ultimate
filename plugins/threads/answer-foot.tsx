// What stands under an answer: in the main chat, the button that starts a thread and the threads started there; in a
// thread, the button that sends the answer to the main chat.
import { Chip, IconButton, Tooltip } from "@earendil-works/elanor-react";
import {
	ArrowUpwardIcon,
	ForumIcon,
	useAction,
	useHeld,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionSide, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactElement, useContext } from "react";
import { type LayerProps, timeOf } from "../shared/answer-foot.tsx";
import { Threads } from "./contract.ts";
import { AreaMain, InThread, useOpenThreads } from "./contract.web.ts";
import { messages } from "./messages.ts";
import styles from "./threads.module.css";

export function ThreadsAnswerFoot(props: LayerProps) {
	const thread = useContext(InThread);
	const { BuiltIn } = props;
	const time = timeOf(props.answer);
	if (time === undefined) return <BuiltIn {...props} />;
	return thread === undefined ? <MainFoot {...props} at={time} /> : <InThreadFoot {...props} at={time} />;
}

function InThreadFoot({ at, ...props }: LayerProps & { readonly at: number }) {
	const { t } = useMessages(messages);
	const { thread, bring } = useContext(InThread)!;
	const { BuiltIn } = props;
	// What came before the fork is in the main chat already.
	if (bring === undefined || at < thread.startedAt) return <BuiltIn {...props} />;
	return (
		<BuiltIn
			{...props}
			quoteButton={
				<>
					{props.quoteButton}
					<Named label={t("bring")}>
						<IconButton
							aria-label={t("bring")}
							data-threads-bring=""
							onClick={() => bring({ time: at, text: props.answer.markdown })}
						>
							<ArrowUpwardIcon />
						</IconButton>
					</Named>
				</>
			}
		/>
	);
}

const THREADS = ["threads"] as const;

function MainFoot({ at, ...props }: LayerProps & { readonly at: number }) {
	const { t } = useMessages(messages);
	const { BuiltIn, place } = props;
	const [main] = usePageSlot(AreaMain, useSessionSide()?.area ?? "");
	// Not in another conversation's transcript of the same area: a subagent's.
	const session = place !== undefined && place.conversation === main ? place.session : undefined;
	const hold = useHeld(Threads, session && { session }, THREADS);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const open = useOpenThreads();
	// The same elements around the row's buttons from the start, so that none of them is made anew later.
	if (held === undefined || open === undefined)
		return (
			<BuiltIn
				{...props}
				quoteButton={
					<>
						{props.quoteButton}
						{null}
					</>
				}
			/>
		);
	const { send } = held.can;
	const here = held.data.threads.filter(({ answer, title }) => answer === at && title !== "");
	const start = async () => {
		if (send === undefined) return;
		const started = await action.run((ctx) => send.start({ answer: at as (typeof here)[number]["answer"] }, ctx));
		if (started.kind === "done") open(started.value.conversation);
	};
	const only = here.length === 1 ? here[0] : undefined;
	const busy = here.some((thread) => thread.busy);
	return (
		<BuiltIn
			{...props}
			quoteButton={
				send === undefined ? (
					<>
						{props.quoteButton}
						{null}
					</>
				) : (
					<>
						{props.quoteButton}
						<Named label={action.error ?? t("start")}>
							<IconButton
								aria-label={t("start")}
								data-threads-start=""
								disabled={action.pending}
								focusableWhenDisabled
								onClick={() => void start()}
							>
								<ForumIcon />
							</IconButton>
						</Named>
					</>
				)
			}
			timeNode={
				<>
					{props.timeNode}
					{here.length === 0 ? null : (
						<Chip.Root
							className={styles.chip}
							data-threads-here={here.length}
							render={<button onClick={() => open(only?.conversation)} type="button" />}
							variant="soft"
						>
							<Chip.Icon>{busy ? <WorkingMark working /> : <ForumIcon />}</Chip.Icon>
							<Chip.Label>
								{only === undefined ? t("count", here.length) : only.title}
								{busy ? ` · ${t("replying")}` : only?.closed ? ` · ${t("closedOnes")}` : ""}
							</Chip.Label>
						</Chip.Root>
					)}
					{action.error === undefined ? null : <span role="alert">{action.error}</span>}
				</>
			}
		/>
	);
}

function Named({ label, children }: { readonly label: string; readonly children: ReactElement }) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger render={children} />
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>{label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}
