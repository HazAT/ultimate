// The signs a specialist's file can name, and its tile. Lucide, https://lucide.dev, ISC licence.
import type { ComponentType } from "react";
import { Sign as Tile } from "../branches/contract.web.ts";
import { lucide } from "../shared/icons.tsx";
import type { Sign } from "./contract.ts";

const SIGN: Record<Sign, ComponentType> = {
	star: lucide(
		"M11.5 2.3a.5.5 0 0 1 1 0l2.3 4.7a2.1 2.1 0 0 0 1.6 1.2l5.2.8a.5.5 0 0 1 .3.9l-3.8 3.7a2.1 2.1 0 0 0-.6 1.9l.9 5.1a.5.5 0 0 1-.8.6l-4.6-2.4a2.1 2.1 0 0 0-2 0l-4.6 2.4a.5.5 0 0 1-.8-.6l.9-5.1a2.1 2.1 0 0 0-.6-1.9L2.1 9.9a.5.5 0 0 1 .3-.9l5.2-.8A2.1 2.1 0 0 0 9.2 7z",
	),
	pen: lucide("M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"),
	film: lucide(
		"M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M7 3v18M3 7.5h4M3 12h18M3 16.5h4M17 3v18M17 7.5h4M17 16.5h4",
	),
	cube: lucide(
		"M21 8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7ZM3.3 7l8.7 5 8.7-5M12 22V12",
	),
	game: lucide(
		"M6 12h4M8 10v4M15 13h.01M18 11h.01M6 6h12a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4",
	),
	music: lucide("M9 18V5l12-2v13M3 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M15 16a3 3 0 1 0 6 0 3 3 0 1 0-6 0"),
	camera: lucide(
		"M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3zM9 13a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
	),
	book: lucide(
		"M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z",
	),
	chart: lucide("M3 3v16a2 2 0 0 0 2 2h16M18 17V9M13 17V5M8 17v-3"),
	code: lucide("m16 18 6-6-6-6M8 6l-6 6 6 6"),
	globe: lucide("M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M2 12h20M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"),
	wrench: lucide(
		"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z",
	),
};

/** The colour all of them share: which one it is, its sign says. */
export const HUE = "teal";

/** The sign alone, for a tile drawn elsewhere. */
export function SignOf({ sign }: { readonly sign: Sign | undefined }) {
	const Drawn = SIGN[sign ?? "star"] ?? SIGN.star;
	return <Drawn />;
}

/** Its tile, as high as a line of text. */
export const SpecialistSign = ({ sign }: { readonly sign: Sign | undefined }) => (
	<Tile hue={HUE}>
		<SignOf sign={sign} />
	</Tile>
);
