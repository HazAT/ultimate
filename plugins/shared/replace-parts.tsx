// Replaces parts of Pi Roam's page so that an error of ours never costs more than our look. Each replacement stands in
// the shared error boundary, at its very top. Pi Roam hands most parts no built-in one to fall back on, so one that
// throws is taken out of the page's `Components` registry: Pi Roam then draws its own in the same place, until the page
// is loaded again or the plugin applied.
import { contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, useEffect } from "react";
import { Guard } from "./guard.tsx";

type Entry = ReturnType<typeof componentOf>;
type Token<Props> = Parameters<typeof componentOf<Props>>[0];
type Replacement = { readonly name: string; entry(failed: () => void): Entry };

/** `Ours` in place of `token`'s component, for `replaceParts`. */
export function replacement<Props extends object>(token: Token<Props>, Ours: ComponentType<Props>): Replacement {
	return {
		name: token.name,
		entry(failed) {
			const Guarded = (props: Props) => (
				<Guard fallback={<Withdrawn failed={failed} />} what={`our ${token.name}`}>
					<Ours {...props} />
				</Guard>
			);
			return componentOf(token, Guarded, { replaces: true });
		},
	};
}

/** Contributes `parts` under `name`, an id of the plugin, each until it fails. */
export function replaceParts(host: FacetHost<PiRoamPrincipal>, name: string, parts: readonly Replacement[]): void {
	contribute(host, name, (self) => {
		const shown = self.writable<readonly Entry[]>([]);
		shown.set(
			parts.map(({ name, entry }) => entry(() => shown.set(shown.value.filter((each) => each.token.name !== name)))),
		);
		self.contribute(Components, shown);
	});
}

/**
 * `Ours` around `token`'s component, which it gets as `BuiltIn`. Pi Roam hands a part no built-in one, and a replacement
 * hides it: so it is taken from the page's registry before ours stands there. Whatever `Ours` adds needs a boundary of its own.
 */
export function wrapPart<Props extends object>(
	host: FacetHost<PiRoamPrincipal>,
	name: string,
	token: Token<Props>,
	Ours: ComponentType<Props & { readonly BuiltIn: ComponentType<Props> }>,
): void {
	contribute(host, name, (self) => {
		const offered = self.registry(Components);
		const shown = self.writable<readonly Entry[]>([]);
		const wrap = (now: typeof offered.value) => {
			const found = now.get(token.name)?.value;
			if (found === undefined || found.replaces === true) return;
			const BuiltIn = found.component as ComponentType<Props>;
			shown.set([componentOf(token, (props: Props) => <Ours {...props} BuiltIn={BuiltIn} />, { replaces: true })]);
		};
		self.contribute(Components, shown);
		wrap(offered.value);
		self.on(offered, (event) => {
			if (event.kind === "value") wrap(event.value);
		});
	});
}

/** Stands where our part broke until Pi Roam's own is drawn there. */
function Withdrawn({ failed }: { readonly failed: () => void }) {
	useEffect(() => {
		failed();
	}, [failed]);
	return null;
}
