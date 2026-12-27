// An agent's Markdown whose links to a page of this Pi open in the page; every other link stays as Elanor draws it.
import type { UrlTransform } from "@earendil-works/elanor-markdown/core";
import {
	Markdown,
	type MarkdownComponents,
	type MarkdownLinkProps,
	type MarkdownProps,
	markdownComponents,
} from "@earendil-works/elanor-markdown/react";
import { Link } from "@earendil-works/elanor-react";
import { useLinkHref } from "@earendil-works/pi-roam/v1/web";
import { useCallback } from "react";

/** `text` as Elanor's Markdown, but a link to `/`, `/-/…`, `/w/…` or `/at/…`, as a path or on the page's own origin, moves the page. */
export function PageMarkdown(props: Omit<MarkdownProps, "components" | "urlTransform">) {
	const href = useLinkHref();
	const urlTransform = useCallback<UrlTransform>(
		(url, kind, address) => {
			const path = kind === "link" ? pagePath(url) : undefined;
			return path === undefined ? address : href(path);
		},
		[href],
	);
	return <Markdown {...props} components={COMPONENTS} urlTransform={urlTransform} />;
}

// The addresses the page's router reads: home, an app's piece, a place, an arrival.
const PAGE = /^\/(?:$|[?#]|(?:-|w|at)(?:[/?#]|$))/;

/** The page's own address `url` names (a path, or a full address on this origin), or `undefined`. */
function pagePath(url: string): string | undefined {
	const parsed = URL.parse(url, location.href);
	// A path as written, or a full address on this origin; `//host`, `javascript:` and the like are never one.
	const own = url.startsWith("/")
		? !url.startsWith("//")
		: /^https?:/i.test(url) && parsed?.origin === location.origin;
	if (!own || parsed === null) return undefined;
	const path = parsed.pathname + parsed.search + parsed.hash;
	return PAGE.test(path) ? path : undefined;
}

/** A link to one of the page's addresses has no new tab: the page's own listener follows a plain click in place. */
function PageLink(props: MarkdownLinkProps) {
	const root = useLinkHref()("/");
	const href = props.target.kind === "web" ? props.target.href : "";
	// Under a framing host's link base, its addresses; else the paths `PageMarkdown` alone makes of links.
	const own =
		root === "/" ? href.startsWith("/") : href.startsWith(root) && /^(?:$|[/?#])/.test(href.slice(root.length));
	if (!own) return <ElanorLink {...props} />;
	return (
		<Link href={href} title={props.title ?? undefined} data-reveal="whole">
			{props.children}
		</Link>
	);
}

const ElanorLink = markdownComponents.link;

const COMPONENTS: Partial<MarkdownComponents> = { link: PageLink };
