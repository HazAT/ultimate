// The list that opens at an "@" in a card's field: people, things and files, from the same sources as in the chat's
// message box. Smaller than that one: it looks where the asking session is, and a name is a mention once it is picked.
import { Composer, type ComposerSuggestionTrigger } from "@earendil-works/elanor-react";
import type { JsonValue } from "@earendil-works/pi-roam/v1";
import type { MentionTypeName, MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import {
	ChevronRightIcon,
	useMessages,
	useMessageText,
	useNarrowViewport,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import {
	type Found,
	groupOrder,
	groupRank,
	type ListReport,
	type MentionTypeEntry,
	MentionTypes,
	useReportedList,
} from "@earendil-works/pi-roam/v1/web/mentions";
import { ComposerParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, useCallback, useMemo, useState } from "react";
import styles from "./ask.module.css";
import { type Chip, chipOf } from "./files.ts";
import { messages } from "./messages.ts";

type Match = NonNullable<ReturnType<typeof Composer.useSuggestionMatch>>;
type Source = {
	readonly key: string;
	readonly component: NonNullable<MentionTypeEntry["page"]["source"]>;
	readonly entry: MentionTypeEntry;
};
type Item = {
	readonly key: string;
	readonly type: MentionTypeName;
	readonly subject: JsonValue;
	readonly label: string;
	readonly hint?: string | undefined;
	readonly score: number;
	readonly Icon: ComponentType;
	/** A folder: what is typed on to look into it. */
	readonly continueWith?: string | undefined;
};

export function MentionList({ where }: { readonly where: MentionWhere }) {
	const parts = useRegistry(ComposerParts);
	const triggers = useMemo(
		() =>
			[...(parts?.values() ?? [])].flatMap(({ value }): ComposerSuggestionTrigger[] =>
				value.slot === "suggestions" && value.completes.kind === "mentions" && value.completes.types === "all"
					? [value.trigger]
					: [],
			),
		[parts],
	);
	const match = Composer.useSuggestionMatch(triggers);
	/** Where it was closed: it stays closed at that "@". */
	const [closed, setClosed] = useState<number>();
	if (match === null && closed !== undefined) setClosed(undefined);
	if (match === null || match.range.start === closed) return null;
	return <Matching key={match.range.start} match={match} onClosed={setClosed} where={where} />;
}

function Matching({
	match,
	where,
	onClosed,
}: {
	readonly match: Match;
	readonly where: MentionWhere;
	readonly onClosed: (at: number) => void;
}) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const phone = useNarrowViewport();
	const types = useRegistry(MentionTypes);
	const { insert } = Composer.useActions<Chip>();
	const groups = useMemo(() => {
		const found = new Map<string, { key: string; title: string; rank: number; plugin: string; sources: Source[] }>();
		for (const { value: entry, plugin } of types?.values() ?? []) {
			const { source: component, title } = entry.page;
			if (component === undefined) continue;
			const key = entry.group === "own" ? entry.type.name : entry.group;
			const group = found.get(key) ?? {
				key,
				title: text(title),
				rank: groupRank(entry.group),
				plugin,
				sources: [],
			};
			group.sources.push({ key: entry.type.name, component, entry });
			found.set(key, group);
		}
		return [...found.values()].sort(groupOrder);
	}, [types, text]);
	const list = useReportedList<Source, Match, Item, string>(match, groups, phone ? PHONE : DESKTOP);
	const { shown } = list;
	const results = useMemo(
		() => shown && { match: shown.asked, items: shown.groups.flatMap(({ items }) => items) },
		[shown],
	);
	// What an earlier query found is shown until this one's answer is there, but not picked.
	const stale = new Set(shown?.groups.flatMap(({ items, found }) => items.slice(found)));
	// Words typed on after an "@" that names nothing.
	const quiet = match.query.includes(" ");
	let index = 0;
	return (
		<>
			{list.sources.map((source) => (
				<Asked
					key={source.key}
					query={match.query}
					report={list.reporterOf(source)}
					source={source}
					where={where}
				/>
			))}
			{quiet && list.empty ? null : (
				<Composer.Suggestions
					match={match}
					onItemPick={(item: Item, { range, character }, { event }) => {
						if (stale.has(item)) return;
						const into =
							event instanceof KeyboardEvent
								? event.key === "Tab"
								: event.target instanceof Element && event.target.closest("[data-ask-into]") !== null;
						if (item.continueWith !== undefined && into)
							insert(`${character}${item.continueWith}`, { at: range, reason: "item-press", event });
						else insert(chipOf(item), { at: range, reason: "item-press", event, space: true });
					}}
					onOpenChange={(open, { reason }) => {
						if (!open && reason !== "input-change" && reason !== "focus-out") onClosed(match.range.start);
					}}
					results={results}
				>
					<Composer.SuggestionStatus />
					<Composer.SuggestionPortal>
						<Composer.SuggestionPositioner collisionAvoidance={{ fallbackAxisSide: "none" }}>
							<Composer.SuggestionPopup className={styles.found} data-ask-mentions="">
								<Composer.SuggestionList aria-label={t("suggestions")}>
									{shown?.groups.map(({ key, title, items }) => (
										<Composer.SuggestionGroup key={key}>
											<Composer.SuggestionGroupLabel>{title}</Composer.SuggestionGroupLabel>
											{items.map((item) => (
												<Composer.SuggestionItem disabled={stale.has(item)} index={index++} key={item.key}>
													<item.Icon />
													<span className={styles.foundName}>{item.label}</span>
													<span className={styles.foundHint}>{item.hint}</span>
													{item.continueWith === undefined ? null : (
														<span className={styles.into} data-ask-into="" title={t("goInto")}>
															<ChevronRightIcon />
														</span>
													)}
												</Composer.SuggestionItem>
											))}
										</Composer.SuggestionGroup>
									))}
								</Composer.SuggestionList>
								{quiet ? null : (
									<Composer.SuggestionEmpty>
										{list.done ? (list.error ?? t("nothingFound")) : t("searching")}
									</Composer.SuggestionEmpty>
								)}
							</Composer.SuggestionPopup>
						</Composer.SuggestionPositioner>
					</Composer.SuggestionPortal>
				</Composer.Suggestions>
			)}
		</>
	);
}

/** How many a group shows, and how many when it lists a folder. */
const DESKTOP = { group: 5, step: 12 };
const PHONE = { group: 3, step: 6 };

/** One type's search for what is typed. */
function Asked({
	source: { component: Search, entry },
	query,
	where,
	report,
}: {
	readonly source: Source;
	readonly query: string;
	readonly where: MentionWhere;
	readonly report: (found: ListReport<Item>) => void;
}) {
	const { type, page } = entry;
	const scope = useMemo(() => ({ workspace: where.workspace }), [where]);
	const mapped = useCallback(
		(found: Found<JsonValue>) =>
			report({
				...found,
				items: found.items.map(({ key, icon, ...item }) => ({
					...item,
					key: `${type.name}:${key}`,
					type: type.name,
					Icon: icon ?? page.icon,
				})),
			}),
		[report, type, page],
	);
	return <Search base purpose="insert" query={query} report={mapped} scope={scope} where={where} />;
}
