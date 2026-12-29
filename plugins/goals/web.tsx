// Goals on the page: the project's view, a proposed goal, and the cards of a goal in the transcript.
import { Button, Stack } from "@earendil-works/elanor-react";
import { agentTool, defineFacet, type SessionId, type Static, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type RequestFormProps,
	requestForm,
	TaskAltIcon,
	thingPage,
	useAction,
	useMessages,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	type EntryRendererProps,
	entryRenderer,
	type ItemCall,
	toolCard,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentProps, useState } from "react";
import { EventCard, eventLink } from "../shared/event-card.tsx";
import { unmarked } from "../shared/first-words.ts";
import { guarded, saying } from "../shared/guard.tsx";
import { Flag, Out } from "../shared/icons.tsx";
import { summary } from "../shared/summary.ts";
import { GoalBar } from "./bar.tsx";
import { GoalsKind, GoalsView, News, type NewsData, Proposal, START_TOOL } from "./contract.ts";
import { messages } from "./messages.ts";
import { goalsPlugin } from "./plugin.ts";
import { BOARD, useGoals } from "./use-goals.ts";
import { Criteria, GoalSummary, GoalsPage, HandsOffRow, outcomeOf } from "./view.tsx";
import styles from "./web.module.css";

const CARDS = {
	propose: "cardPropose",
	criteria: "cardCriteria",
	decide: "cardDecide",
	met: "cardMet",
	failed: "cardFailed",
	pause: "cardPause",
	resume: "cardResume",
} as const;

const broken = saying(messages.message("broken"));
const Page = guarded<ComponentProps<typeof GoalsPage>>("the project's goals", GoalsPage, broken);

export default defineFacet((_host, self) => {
	thingPage(self, GoalsKind, {
		title: messages.message("kindTitle"),
		...summary(messages.message("kindLine")),
		icon: TaskAltIcon,
		views: [
			{
				id: GoalsView,
				title: messages.message("kindTitle"),
				area: "main",
				component: Page,
				read: BOARD,
			},
		],
	});
	composerPart(self, {
		slot: "below",
		part: goalsPlugin.id("bar"),
		component: guarded("the goal's bar", GoalBar),
	});
	entryRenderer(self, News, guarded("a goal's card", GoalNews, broken));
	requestForm(self, Proposal, guarded("a proposed goal", ProposalForm, broken), {
		icon: TaskAltIcon,
		title: messages.message("proposal"),
		description: ProposedText,
	});
	for (const [verb, message] of Object.entries(CARDS))
		toolCard(self, agentTool(GoalsKind.name, verb), {
			describe: () => ({ kind: "tool", verb: messages.message(message) }),
		});
	toolCard(self, agentTool(GoalsKind.name, "finish"), {
		describe: () => ({ kind: "tool", verb: messages.message("cardFinish") }),
		standalone: true,
		item: guarded("a goal's report", Report, broken),
	});
	toolCard(self, agentTool(GoalsKind.name, START_TOOL), {
		describe: () => ({ kind: "tool", verb: messages.message("cardStart") }),
		standalone: true,
		item: guarded("a started goal's card", Started, broken),
	});
	self.contribute(Translations, messages.translations);
});

/** What happened to a goal, over the goal as it is now. */
function GoalNews({ entry, session }: EntryRendererProps<NewsData>) {
	const { t } = useMessages(messages);
	const { goal, what } = entry.data;
	const title = {
		started: "newsStarted",
		handsOff: "newsHandsOff",
		handsOn: "newsHandsOn",
		lost: "newsLost",
	} as const;
	return <GoalCard goal={goal} session={session} title={what === "ended" ? undefined : t(title[what])} />;
}

/** The goal a tool's call was about; none while it runs, and none if it was refused. */
const goalOf = ({ details, subject }: ItemCall) => ((details ?? subject ?? {}) as { readonly goal?: string }).goal;

/** What `finish` ended, as its report. */
const Report = ({ call }: { readonly call: ItemCall }) => (
	<GoalCard goal={goalOf(call)} session={call.session} title={undefined} />
);

/** What `start` started for whoever asked. */
function Started({ call }: { readonly call: ItemCall }) {
	const { t } = useMessages(messages);
	const goal = goalOf(call);
	return goal === undefined ? null : <GoalCard goal={goal} session={call.session} title={t("newsStarted")} />;
}

/** A goal in the transcript: one that ended is its report. */
function GoalCard({
	goal: id,
	session,
	title,
}: {
	readonly goal: string | undefined;
	readonly session: SessionId;
	readonly title: string | undefined;
}) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const found = useGoals(session);
	const goal = found?.board.goals.find(({ goal }) => goal === id);
	if (found === undefined || goal === undefined)
		return title === undefined ? null : <EventCard Icon={Flag} state={title} tone="link" />;
	const { end, waiting } = goal;
	// Why it needs a person, or why it failed, before what it is.
	const lead = waiting !== "" ? t("waiting", waiting) : (end?.outcome === "blocked" && end.summary) || goal.text;
	return (
		<EventCard
			action={
				side === undefined ? null : (
					<button
						aria-label={t("open")}
						className={eventLink}
						onClick={() => side.open(found.thing)}
						type="button"
					>
						<Out />
						<span>{t("open")}</span>
					</button>
				)
			}
			data={{ "data-goals-card": end?.outcome ?? "open" }}
			Icon={Flag}
			lead={{ text: lead, full: null }}
			state={end === null ? (title ?? t("goal")) : outcomeOf(end, t)}
			tone={
				end === null
					? "link"
					: end.outcome === "met"
						? "positive"
						: end.outcome === "blocked"
							? "negative"
							: "neutral"
			}
		>
			<GoalSummary goal={goal} headed />
		</EventCard>
	);
}

/** The whole goal, line for line, without Markdown's marks. */
const ProposedText = ({ input }: { readonly input: Static<typeof Proposal.input> }) =>
	input.text.split("\n").map(unmarked).join("\n");

type ProposalProps = RequestFormProps<Static<typeof Proposal.input>, Static<typeof Proposal.answer>>;

/** A proposed goal, its words over it: Start starts it as the person who presses, then settles the card. */
function ProposalForm({
	request,
	input,
	session,
	workspace,
	canAnswer,
	pending,
	failed,
	answer,
	decline,
}: ProposalProps) {
	const { t } = useMessages(messages);
	const [handsOff, setHandsOff] = useState(false);
	const hold = useThing(GoalsKind, session ?? workspace, canAnswer ? input.goals : undefined, BOARD);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const write = hold.kind === "ready" ? hold.held.can.write : undefined;
	const { text, criteria } = input;
	// The proposal's own goal, started by a press whose answer got lost, isn't in the way: pressed again, it settles.
	const taken =
		hold.kind === "ready" &&
		hold.held.data.board?.goals.some((one) => one.end === null && !(one.proposed && one.text === text)) === true;
	const start = async () => {
		const asked = { text, criteria, handsOff, proposed: true, call: `proposal:${request}` };
		if ((await action.run((ctx) => write!.start(asked, ctx))).kind === "done") await answer({});
	};
	return (
		<Stack align="stretch" data-goals-proposal={request} gap="small">
			<Criteria criteria={criteria.map((text) => ({ text, state: "open", tries: 0 }))} />
			{canAnswer ? (
				<>
					<HandsOffRow checked={handsOff} onChange={setHandsOff} />
					<ErrorLine
						text={failed ? t("answerFailed") : taken && !pending && !action.pending ? t("oneOpen") : action.error}
					/>
					<Stack align="center" className={styles.actions} direction="row" gap="small" wrap="wrap">
						<Button disabled={pending || action.pending} hierarchy="tertiary" onClick={() => void decline()}>
							{t("decline")}
						</Button>
						<Button
							data-goals-start=""
							disabled={write === undefined || taken}
							onClick={() => void start()}
							pending={pending || action.pending}
						>
							{t("start")}
						</Button>
					</Stack>
				</>
			) : null}
		</Stack>
	);
}
