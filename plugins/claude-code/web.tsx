// The provider on its Settings page: whether it works, how much of the plan is used, its models, and what the command is.
import { Text } from "@earendil-works/elanor-react";
import { defineFacet, NO_TIME, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	RowList,
	TextRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { ModelsRefreshedRow, ModelsRow } from "@earendil-works/pi-roam/v1/web/providers";
import { Group, Intro, Page } from "../shared/settings-look.tsx";
import { summary } from "../shared/summary.ts";
import { ClaudeMark } from "./claude-mark.tsx";
import { ClaudeModels } from "./contract.ts";
import { messages } from "./messages.ts";
import { UsageRows } from "./usage-rows.tsx";

const READ = ["info", "models", "modelsRefreshedAt", "usage", "about", "cli"] as const;

export default defineFacet((_host, self) => {
	thingPage(self, ClaudeModels, {
		title: messages.message("kindTitle"),
		...summary(messages.message("kindLine")),
		icon: ClaudeMark,
		views: [],
		configuration: true,
		status: { component: Status, read: ["cli"] },
		settings: { component: Settings, read: READ },
	});
	self.contribute(Translations, messages.translations);
});

function Status({ held }: ThingSettingsProps<typeof ClaudeModels, readonly ["cli"]>) {
	const { t } = useMessages(messages);
	const { state, plan, variables } = held.data.cli;
	const said =
		state === "ready" ? t("ready", plan) : state === "conflict" ? t("conflict", variables.join(", ")) : t(state);
	return <Text data-claude-status={state}>{said}</Text>;
}

function Settings({ held, readOnly }: ThingSettingsProps<typeof ClaudeModels, typeof READ>) {
	const { t } = useMessages(messages);
	const { info, models, modelsRefreshedAt, usage, about, cli } = held.data;
	const refresh = readOnly ? undefined : held.can.manage?.refreshModels;
	const action = useAction(held.can.manage);
	// A login that is billed per request has no plan and no limits.
	const limited = info.status === "signedIn" && (cli.plan !== "" || usage.at !== NO_TIME);
	const path = useWatch(held.can.inspect?.command) ?? "";
	return (
		<Page>
			<Intro
				label={t("howItApplies")}
				line={t("intro")}
				notes={[t(about.credits ? "counts" : "countsAndStops"), t("loginNote")]}
			/>
			{limited ? <UsageRows usage={usage} /> : null}
			<Group title={t("details")}>
				<RowList>
					<ModelsRow models={models.rows} providerName={info.providerName} />
					<ModelsRefreshedRow
						refreshedAt={modelsRefreshedAt}
						refresh={
							refresh && { run: () => void action.run((ctx) => refresh({}, ctx)), pending: action.pending }
						}
					/>
					{about.checkedAt === NO_TIME ? null : (
						<ValueRow label={t("checked")} value={t("checkedAt", about.checkedAt)} />
					)}
					{about.version === "" ? null : <ValueRow label={t("command")} value={about.version} />}
					{path === "" ? null : <TextRow data={{ "data-claude-path": "" }} empty="" text={path} whole />}
				</RowList>
			</Group>
			<ErrorLine text={action.error} />
		</Page>
	);
}
