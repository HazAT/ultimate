// The plans found on this machine, first on a Pi without a model, in this order: Claude Code (always: found and logged in,
// logged out, or not installed), ChatGPT where the `codex` command is logged in, Google AI Ultra where Antigravity is. Each
// one found has one key that makes its provider; the first usable one is recommended.
import { Button } from "@earendil-works/elanor-react";
import type { KindName, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import {
	ErrorLine,
	type Held,
	useAction,
	useComponent,
	useHeld,
	useKindIcon,
	useMakeIn,
	useMessages,
	useWatch,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { SignInPress, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import type { ReactNode } from "react";
import { ClaudeMachine, ClaudeModels } from "../claude-code/contract.ts";
import { SetupFound } from "./contract.ts";
import styles from "./home.module.css";
import { messages } from "./messages.ts";

const READ = ["cli"] as const;
const FOUND = ["found"] as const;
const NOTHING = [] as const;
const NONE = {};

/** The install line of Claude Code's own docs (code.claude.com, December 2026). */
const INSTALL = "curl -fsSL https://claude.ai/install.sh | bash";
const LOGIN = "claude auth login";

/** Sign-ins with Pi's own app, which OpenAI and Google allow for Pi: the provider, its name and the press's words. */
const CHATGPT = {
	type: "openai",
	name: "OpenAI",
	title: "chatgptTitle",
	line: "chatgptLine",
	key: "chatgptKey",
} as const;
const GOOGLE = {
	type: "google-ai-ultra",
	name: "Google AI Ultra plan",
	title: "googleTitle",
	line: "googleLine",
	key: "googleKey",
} as const;

export function Plans({ pi }: { readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const machine = useHeld(ClaudeMachine, NONE, READ);
	const claude = machine.kind === "ready" ? machine.held : undefined;
	const models = useWatch(claude?.plain.models);
	const found = useHeld(SetupFound, NONE, FOUND);
	const machineFound = found.kind === "ready" ? found.held.data.found : null;
	const state = claude?.data.cli.state;
	// Pi Roam 1.11 has no Google AI Ultra plan.
	const google = machineFound?.antigravity === true && builtInKindOf(GOOGLE.type) !== undefined;
	const chatgpt = machineFound?.codex === true && builtInKindOf(CHATGPT.type) !== undefined;
	const usable = state === "ready" && (models ?? 0) > 0;
	const first = usable ? "claude" : chatgpt ? "chatgpt" : google ? "google" : undefined;
	const checking = useAction(found.kind === "ready" ? found.held : undefined);
	const lookAgain = () => {
		if (found.kind === "ready") void checking.run((ctx) => found.held.plain.check({}, ctx));
	};
	return (
		<section aria-labelledby="ultimate-plans" className={styles.section} data-ultimate-plans="">
			<h2 id="ultimate-plans">{t("chooseTitle")}</h2>
			<p className={styles.quiet}>{t("chooseLine")}</p>
			<SignInResume value="started-here">
				<div className={styles.plans}>
					{claude === undefined ? null : (
						<ClaudePlan
							held={claude}
							models={models}
							onCheck={lookAgain}
							pi={pi}
							recommended={first === "claude"}
						/>
					)}
					{chatgpt ? <SignInPlan pi={pi} plan={CHATGPT} recommended={first === "chatgpt"} /> : null}
					{google ? <SignInPlan pi={pi} plan={GOOGLE} recommended={first === "google"} /> : null}
				</div>
			</SignInResume>
			{chatgpt || google ? <p className={styles.quiet}>{t("terms")}</p> : null}
		</section>
	);
}

type PlanProps = {
	readonly kind: KindName;
	readonly name: string;
	readonly recommended: boolean;
	readonly state: string;
	readonly line: ReactNode;
	readonly children: ReactNode;
};

/** One plan: its mark and name, whether it is recommended, what is known of it, and its keys. */
function Plan({ kind, name, recommended, state, line, children }: PlanProps) {
	const { t } = useMessages(messages);
	const Icon = useKindIcon()(kind);
	return (
		<section
			aria-label={name}
			className={styles.plan}
			data-plan-state={state}
			data-recommended={recommended ? "" : undefined}
		>
			<div className={styles.planHead}>
				<span aria-hidden className={styles.planMark}>
					<Icon />
				</span>
				<span className={styles.title}>{name}</span>
				{recommended ? <span className={styles.recommended}>{t("recommended")}</span> : null}
			</div>
			{line}
			<div className={styles.acts}>{children}</div>
		</section>
	);
}

type Machine = Held<typeof ClaudeMachine, typeof READ>;

/** Claude Code, always: one press where its command is logged in, else what is missing and Check again. */
function ClaudePlan({
	pi,
	held,
	models,
	recommended,
	onCheck,
}: {
	readonly pi: WorkspaceId;
	readonly held: Machine;
	readonly models: number | undefined;
	readonly recommended: boolean;
	readonly onCheck: () => void;
}) {
	const { t } = useMessages(messages);
	const checking = useAction(held);
	const place = useWorkspace(pi, NOTHING);
	const make = place.kind === "ready" ? place.held.can.make : undefined;
	const making = useAction(make);
	const { cli } = held.data;
	const { state } = cli;
	const usable = state === "ready" && (models ?? 0) > 0;
	const isChecking = state === "checking" || (state === "ready" && models === undefined);
	const said = isChecking
		? t("claudeChecking")
		: usable
			? t("claudePlan", cli.plan)
			: state === "missing"
				? t("claudeMissing")
				: state === "loggedOut"
					? t("claudeOut")
					: state === "ready"
						? t("claudeNoModels")
						: state === "conflict"
							? t("claudeConflict", cli.variables.join(", "))
							: t("claudeUnknown");
	const line = (
		<>
			<p>{said}</p>
			{state === "missing" ? <code>{INSTALL}</code> : null}
			{state === "missing" || state === "loggedOut" ? <code>{LOGIN}</code> : null}
			<p className={styles.quiet}>{t("claudeTerms")}</p>
			<ErrorLine text={making.error ?? checking.error} />
		</>
	);
	return (
		<Plan
			kind={ClaudeModels.name}
			line={line}
			name="Claude Code"
			recommended={recommended}
			state={usable ? "usable" : state}
		>
			{usable ? (
				<Button
					disabled={make === undefined || making.pending}
					hierarchy={recommended ? "primary" : "secondary"}
					onClick={() =>
						void making.run((ctx) =>
							make!.makeThing({ kind: ClaudeModels.name, name: "Claude Code", input: {} }, ctx),
						)
					}
				>
					{t("claudeUse")}
				</Button>
			) : isChecking ? null : (
				<Button
					disabled={checking.pending}
					hierarchy="secondary"
					onClick={() => {
						onCheck();
						void checking.run((ctx) => held.plain.check({}, ctx));
					}}
				>
					{t("checkAgain")}
				</Button>
			)}
		</Plan>
	);
}

/** A plan whose provider signs in with Pi's own app: one press opens the sign-in, and its end makes the provider. */
function SignInPlan({
	pi,
	plan,
	recommended,
}: {
	readonly pi: WorkspaceId;
	readonly plan: typeof CHATGPT | typeof GOOGLE;
	readonly recommended: boolean;
}) {
	const { t } = useMessages(messages);
	const Press = useComponent(SignInPress);
	const makeIn = useMakeIn();
	const making = useAction();
	const Kind = builtInKindOf(plan.type);
	if (Kind === undefined || Press === undefined) return null;
	return (
		<Press
			flow={flowOf(Kind)}
			methods={["oauth"]}
			name={plan.name}
			onDone={(attempt) => void making.run((ctx) => makeIn(pi, Kind, { name: plan.name, input: { attempt } }, ctx))}
		>
			{(press) => (
				<Plan
					kind={Kind.name}
					line={
						<>
							<p>{t(plan.line)}</p>
							<ErrorLine text={making.error} />
						</>
					}
					name={t(plan.title)}
					recommended={recommended}
					state={press.kind}
				>
					{press.kind === "rest" ? (
						<Button
							disabled={press.pending}
							hierarchy={recommended ? "primary" : "secondary"}
							onClick={press.start}
						>
							{t(plan.key)}
						</Button>
					) : press.kind === "waiting" ? (
						<>
							<span className={styles.quiet}>{t("waiting")}</span>
							<Button hierarchy="tertiary" onClick={press.cancel}>
								{t("cancel")}
							</Button>
						</>
					) : press.kind === "done" ? (
						<span className={styles.quiet}>{t("signedIn")}</span>
					) : null}
				</Plan>
			)}
		</Press>
	);
}
