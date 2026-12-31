import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

/** A conversation, at an entry; neither: the list. */
export type Spot = { readonly conversation?: number; readonly entry?: number };

const number = (segment: string | undefined) => (/^\d{1,15}$/.test(segment ?? "") ? Number(segment) : undefined);

export const ArchiveRoute: RouteShape<Spot> = {
	parse: (segments) => {
		const [conversation, entry] = segments.map(number);
		if (segments.length > 2 || (segments.length > 0 && conversation === undefined)) return undefined;
		return {
			value: { ...(conversation !== undefined && { conversation }), ...(entry !== undefined && { entry }) },
			inner: [],
		};
	},
	format: ({ conversation, entry }) => [conversation, entry].filter((each) => each !== undefined).map(String),
};
