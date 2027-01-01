// The device a page's link comes from, read where the link opens: its kind and browser from the `User-Agent`, its host
// name from the address the request came from. Only what the request and the network say: nothing is guessed.
import { execFile } from "node:child_process";
import { Resolver } from "node:dns/promises";
import { hostname } from "node:os";
import { promisify } from "node:util";
import { type Context, reportError } from "@earendil-works/pi-roam/v1";
import type { HttpRequest } from "@earendil-works/pi-roam/v1/server";
import type { Device, Kind } from "./contract.ts";

const run = promisify(execFile);

/** How long a name may take to look up, in ms: the link doesn't wait for it, but a lookup that hangs is given up. */
const LOOKUP_MS = 2_000;

/** The browsers a `User-Agent` names, the first that matches (Edge and Opera also say Chrome; Chrome says Safari). */
const BROWSERS: readonly (readonly [RegExp, string])[] = [
	[/\bEdg(e|A|iOS)?\//, "Edge"],
	[/\bOPR\/|\bOpera\b/, "Opera"],
	[/\bSamsungBrowser\//, "Samsung Internet"],
	[/\bFirefox\/|\bFxiOS\//, "Firefox"],
	[/\bCriOS\/|Chrome\//, "Chrome"],
	[/\bSafari\//, "Safari"],
	// An app's window onto the page, as Pi's own app on a Mac: the system's web view names no browser.
	[/\bAppleWebKit\//, "web view"],
];

/** The systems a `User-Agent` names, the first that matches (Android says Linux; an iPhone says Mac OS X), and their kind. */
const SYSTEMS: readonly (readonly [RegExp, string, Kind])[] = [
	[/\bAndroid\b/, "Android", "phone"],
	[/\biPhone\b/, "iPhone", "phone"],
	[/\biPad\b/, "iPad", "tablet"],
	[/\bCrOS\b/, "ChromeOS", "computer"],
	// An iPad's Safari says Mac: it reads as a computer.
	[/\bMac OS X\b|\bMacintosh\b/, "Mac", "computer"],
	[/\bWindows\b/, "Windows", "computer"],
	[/\bLinux\b/, "Linux", "computer"],
];

/** The kind and the browser `userAgent` names (`null` for what it doesn't name): "Chrome on Mac". */
export function browserOf(userAgent: string | null): Pick<Device, "kind" | "browser"> {
	const browser = userAgent === null ? undefined : BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1];
	const system = userAgent === null ? undefined : SYSTEMS.find(([pattern]) => pattern.test(userAgent));
	const words = [browser, system?.[1]].filter((word) => word !== undefined).join(" on ");
	return { kind: system?.[2] ?? null, browser: words === "" ? null : words };
}

/**
 * The host name of the device `request` came from, `null` where nothing names it. Behind a proxy on this machine (as
 * `tailscale serve`) the address is the one it forwards (`X-Forwarded-For`), else the connection's own: a header from
 * elsewhere could name anything. An address of the tailnet is named by Tailscale (the device's own name, "Anna's
 * MacBook Air"), any other by DNS; a page of this machine itself, opened at a loopback address, by this machine's name.
 */
export async function hostOf(request: HttpRequest, context: Context): Promise<string | null> {
	const own = request.remoteAddress === undefined || isLoopback(request.remoteAddress);
	const forwarded = own ? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() : undefined;
	const address = own ? forwarded : request.remoteAddress;
	if (address === undefined || address === "") {
		const at = request.headers.get("host") ?? "";
		return own && /^(localhost|127\.[\d.]+|\[::1\])(:\d+)?$/.test(at) ? `${hostname()} (this Pi's machine)` : null;
	}
	if (isLoopback(address)) return `${hostname()} (this Pi's machine)`;
	return (await tailnetName(address, context)) ?? dnsName(address, context);
}

function isLoopback(address: string): boolean {
	return address === "::1" || address.startsWith("127.") || address.startsWith("::ffff:127.");
}

/** The device's own name as Tailscale knows it (`tailscale whois`); `null` where it knows none or isn't installed. */
async function tailnetName(address: string, context: Context): Promise<string | null> {
	try {
		const { stdout } = await run("tailscale", ["whois", "--json", address], { timeout: LOOKUP_MS });
		const { Node: node } = JSON.parse(stdout) as {
			readonly Node?: { readonly ComputedName?: string; readonly Hostinfo?: { readonly Hostname?: string } };
		};
		return node?.Hostinfo?.Hostname || node?.ComputedName || null;
	} catch (error) {
		// Not installed (ENOENT), or no node of the tailnet has that address (exit 1): nothing names it.
		const code = (error as { readonly code?: unknown }).code;
		if (code !== "ENOENT" && code !== 1) reportError(`stamp: tailscale whois ${address}`, error, context);
		return null;
	}
}

/** The name DNS gives `address`; `null` for none. */
async function dnsName(address: string, context: Context): Promise<string | null> {
	const resolver = new Resolver({ timeout: LOOKUP_MS, tries: 1 });
	try {
		return (await resolver.reverse(address))[0] ?? null;
	} catch (error) {
		// No name for that address is the common answer at home.
		const code = (error as { readonly code?: string }).code;
		if (code !== "ENOTFOUND" && code !== "ENODATA") reportError(`stamp: the name of ${address}`, error, context);
		return null;
	}
}
