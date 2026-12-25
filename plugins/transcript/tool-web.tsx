// The cards of web searches and fetched pages, from the answer of Radius's tools. Pages are shown as text, never as markup:
// strangers wrote them.
import type { JsonObject, JsonValue } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ToolCall } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ReactNode } from "react";
import { about, tokensIn } from "../shared/figures.ts";
import { Section as Fold } from "../shared/section-card.tsx";
import { messages } from "./messages.ts";
import styles from "./tool-call.module.css";
import { CutNote } from "./tool-coding.tsx";
import { External, Globe, Search } from "./tool-icons.tsx";
import {
	answerOf,
	argsOf,
	Diagnostics,
	isRunning,
	type Look,
	NoOutput,
	Output,
	REACHABLE,
	Section,
	Shimmer,
	textArg,
	textOf,
} from "./tool-parts.tsx";

type Page = { readonly url: string; readonly title: string; readonly text: string; readonly date: string };
type Of = { readonly call: ToolCall };

const listOf = (value: JsonValue | undefined) => (Array.isArray(value) ? value : []);
const objectsIn = (value: JsonValue | undefined): readonly JsonObject[] =>
	listOf(value).filter(
		(each): each is JsonObject => typeof each === "object" && each !== null && !Array.isArray(each),
	);

/** The answer's pages; none where it has another shape, which is then shown as it is. */
function pagesOf(call: ToolCall): readonly Page[] | undefined {
	const { results } = answerOf(call);
	if (!Array.isArray(results)) return undefined;
	return objectsIn(results).map((page) => ({
		url: textOf(page.url),
		title: textOf(page.title),
		text: textOf(page.fullContent) || textOf(page.text),
		date: textOf(page.publishDate).slice(0, 10),
	}));
}

const host = (url: string) => URL.parse(url)?.hostname.replace(/^www\./, "") ?? url;
const bare = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
function hosts(urls: readonly string[]): string {
	const all = [...new Set(urls.map(host).filter(Boolean))];
	return all.length > 3 ? `${all.slice(0, 3).join(", ")} +${all.length - 3}` : all.join(", ");
}

/** A link only where it leads to the web. */
function Link(props: { readonly url: string; readonly className: string | undefined; readonly children: ReactNode }) {
	const { url, className, children } = props;
	const address = URL.parse(url);
	return address !== null && /^https?:$/.test(address.protocol) ? (
		<a className={className} href={address.href} rel="noreferrer" target="_blank" title={url}>
			{children}
		</a>
	) : (
		<span className={className} title={url}>
			{children}
		</span>
	);
}

/** Around the pages: what is under way, why it failed, an answer of another shape. */
function Answer({ call, running, children }: Of & { readonly running: string; readonly children: ReactNode }) {
	return (
		<>
			<CutNote call={call} />
			{isRunning(call.status) ? (
				<Section>
					<Shimmer>{running}</Shimmer>
				</Section>
			) : call.output === "" ? (
				<NoOutput call={call} />
			) : call.status === "error" || pagesOf(call) === undefined ? (
				<Output call={call} />
			) : (
				children
			)}
			<Diagnostics call={call} />
		</>
	);
}

const SEARCH: Look = {
	sign: Search,
	name: "search",
	Title: ({ call }) => {
		const found = pagesOf(call) ?? [];
		return (
			<>
				<span className={styles.strong}>{textArg(call, "query") || textOf(bodyOf(call).query)}</span>
				{found.length === 0 ? null : <span className={styles.faint}> · {hosts(found.map(({ url }) => url))}</span>}
			</>
		);
	},
	Meta: function SearchMeta({ call }) {
		const { t } = useMessages(messages);
		const found = pagesOf(call);
		return found === undefined ? null : <span>{t("results", found.length)}</span>;
	},
	Body: function SearchBody({ call }) {
		const { t } = useMessages(messages);
		const found = pagesOf(call) ?? [];
		return (
			<Answer call={call} running={t("searching")}>
				{found.length === 0 ? (
					<Section tone="faint">{t("noResults")}</Section>
				) : (
					<ol className={styles.pages}>
						{found.map(({ url, title, text, date }, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: an answer never changes, and may name a page twice.
							<li key={index}>
								<span className={styles.number}>{index + 1}</span>
								<div>
									<Link className={styles.pageTitle} url={url}>
										{title || bare(url)}
									</Link>
									<div className={styles.source}>
										<span>{host(url)}</span>
										{date === "" ? null : <span>{date}</span>}
									</div>
									<p className={styles.excerpt}>{text.replace(/\s+/g, " ").trim()}</p>
								</div>
							</li>
						))}
					</ol>
				)}
			</Answer>
		);
	},
};

/** Radius's tools take their arguments inside `body`. */
function bodyOf(call: ToolCall) {
	const { body } = argsOf(call);
	return typeof body === "object" && body !== null && !Array.isArray(body) ? body : argsOf(call);
}

function addressesOf(call: ToolCall): readonly string[] {
	const { urls, url } = bodyOf(call);
	const given = [...listOf(urls), ...listOf(url), url].filter((each) => typeof each === "string");
	if (given.length > 0 || call.args.kind === "object") return given;
	const kept = /https?:\/\/[^"\\]+(?=")/.exec(call.args.text)?.[0];
	return kept === undefined ? [] : [kept];
}

const FETCH: Look = {
	sign: Globe,
	name: "fetch",
	Title: ({ call }) => {
		const urls = addressesOf(call);
		return <span className={styles.strong}>{urls.length === 1 ? bare(urls[0]!) : hosts(urls)}</span>;
	},
	Meta: function FetchMeta({ call }) {
		const { t } = useMessages(messages);
		const pages = pagesOf(call);
		const missed = objectsIn(answerOf(call).errors).length;
		return (
			<>
				{missed === 0 ? null : <span className={styles.error}>{t("failures", missed)}</span>}
				{pages === undefined ? null : <span>{t("pages", pages.length)}</span>}
			</>
		);
	},
	Body: function FetchBody({ call }) {
		const { t, locale } = useMessages(messages);
		const pages = pagesOf(call) ?? [];
		const errors = objectsIn(answerOf(call).errors);
		return (
			<Answer call={call} running={t("fetching", addressesOf(call).length || 1)}>
				<ul className={styles.pages}>
					{pages.map(({ url, title, text }, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: an answer never changes, and may name a page twice.
						<li key={index}>
							<div>
								<div className={styles.pageTitle}>{title || bare(url)}</div>
								<Link className={styles.source} url={url}>
									<span>{bare(url)}</span>
									<External />
								</Link>
								{text === "" ? null : (
									<div className={styles.content}>
										<Fold
											label={t("content", about(tokensIn(text.length), locale))}
											open={pages.length === 1}
										>
											<div className={styles.pageText} {...REACHABLE}>
												{text}
											</div>
										</Fold>
									</div>
								)}
							</div>
						</li>
					))}
				</ul>
				{errors.length === 0 ? null : (
					<Section tone="error">
						{errors.map((each, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: as above.
							<div key={index}>
								✗ {bare(textOf(each.url))} {textOf(each.message)}
							</div>
						))}
					</Section>
				)}
			</Answer>
		);
	},
};

export function webLook({ name }: ToolCall): Look | undefined {
	if (/web_?search/i.test(name)) return SEARCH;
	return /web_?fetch/i.test(name) ? FETCH : undefined;
}
