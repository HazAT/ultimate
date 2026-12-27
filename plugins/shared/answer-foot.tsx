// The row under an answer, for every plugin of ours that adds to it. Pi Roam lets one plugin replace that row
// (`AnswerFoot`). So each of ours offers a layer, which draws the row over the `BuiltIn` it is given: the next layer, in
// the end Pi Roam's own row. Whichever of them is on and named first replaces the row with all layers there are, so any of
// them works without the others.
//
// Pi Roam tells the row neither its session, its conversation nor its entry. `placeOf` reads them, once for all layers,
// from what Pi Roam writes on the page: when a name there changes, only what needs them goes from the row.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Components, componentOf, plugin, useComponent } from "@earendil-works/pi-roam/v1/web";
import { AnswerFoot, type AnswerFootProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, createContext, useCallback, useContext, useState } from "react";
import { guarded } from "./guard.tsx";

/** Where an answer stands. */
export type AnswerPlace = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly entry: number;
};

export type LayerProps = Omit<AnswerFootProps, "BuiltIn"> & {
	/** Not known in the first render, nor where the page doesn't say. */
	readonly place: AnswerPlace | undefined;
	readonly BuiltIn: ComponentType<LayerProps>;
};

/** Everybody with a layer, the outermost first. In the order Pi Roam loads them, so that the row changes hands least. */
const LAYERS = ["aloud", "context", "threads", "unread"].map((name) => ({
	name,
	token: plugin(`ultimate.${name}`).component<LayerProps>("answer-layer"),
}));

/** Offers `Layer` as plugin `ultimate.<name>`'s, which `LAYERS` names. */
export function answerLayer(
	host: FacetHost<PiRoamPrincipal>,
	name: "aloud" | "context" | "threads" | "unread",
	Layer: ComponentType<LayerProps>,
): void {
	const { token } = LAYERS.find((layer) => layer.name === name)!;
	const Unchanged = ({ BuiltIn, ...props }: LayerProps) => <BuiltIn {...props} BuiltIn={BuiltIn} />;
	const layer = componentOf(token, guarded(`the row under an answer (${name})`, Layer, Unchanged));
	const { id } = plugin(`ultimate.${name}`);
	contribute(host, id("answer-layer"), (self) => self.contribute(Components, [layer]));
	contribute(host, id("answer-row"), (self) => {
		const offered = self.registry(Components);
		const row = self.writable<readonly ReturnType<typeof componentOf>[]>([]);
		const choose = (now: typeof offered.value) => {
			const first = LAYERS.find((each) => now.has(each.token.name));
			row.set(first?.name === name ? ROW : NONE);
		};
		self.contribute(Components, row);
		choose(offered.value);
		self.on(offered, (event) => {
			if (event.kind === "value") choose(event.value);
		});
	});
}

const PiRoams = createContext<ComponentType<AnswerFootProps> | undefined>(undefined);

/** The row from layer `at` on. */
function layersFrom(at: number): ComponentType<LayerProps> {
	const layer = LAYERS[at];
	if (layer === undefined)
		return function Last({ place: _, ...props }) {
			const BuiltIn = useContext(PiRoams)!;
			return <BuiltIn {...props} BuiltIn={BuiltIn} />;
		};
	const Next = layersFrom(at + 1);
	return function Layer(props) {
		const Here = useComponent(layer.token) ?? Next;
		return <Here {...props} BuiltIn={Next} />;
	};
}

const Layers = layersFrom(0);

function Row({ BuiltIn, ...props }: AnswerFootProps) {
	const [place, setPlace] = useState<AnswerPlace>();
	const ref = useCallback((element: HTMLElement | null) => {
		if (element !== null) setPlace(placeOf(element));
	}, []);
	return (
		<PiRoams value={BuiltIn}>
			<div ref={ref}>
				<Layers {...props} BuiltIn={Layers} place={place} />
			</div>
		</PiRoams>
	);
}

const NONE: readonly ReturnType<typeof componentOf>[] = [];
const ROW: typeof NONE = [
	componentOf(
		AnswerFoot,
		guarded("the row under an answer", Row, ({ BuiltIn, ...props }) => <BuiltIn {...props} BuiltIn={BuiltIn} />),
		{ replaces: true },
	),
];

/** Pi Roam's frame of a session, its bare view of one, and a part of ours that stands outside both (a phone's sheet). */
const SESSIONS = ["data-coding-session", "data-transcript-session", "data-ultimate-session"];

function placeOf(element: HTMLElement): AnswerPlace | undefined {
	const chat = chatOf(element);
	const entry = entryOf(element.closest("[data-scroll-anchor]"));
	return chat === undefined || entry === undefined ? undefined : { ...chat, entry };
}

/** Where a standalone tool's card stands, as a question's: its call, and the newest message before it on the page. */
export type CallPlace = Omit<AnswerPlace, "entry"> & { readonly toolCall: string; readonly after: number };

export function callPlaceOf(element: HTMLElement): CallPlace | undefined {
	const chat = chatOf(element);
	// `c:<tool call>`, the row of a standalone tool's call (Pi Roam's `plugins/transcript/rows.ts`, `Activity.call`).
	const row = element.closest('[data-scroll-anchor^="c:"]');
	if (chat === undefined || row === null) return undefined;
	let after = 1;
	for (let before = row.previousElementSibling; before !== null; before = before.previousElementSibling) {
		const entry = entryOf(before);
		if (entry === undefined) continue;
		after = entry;
		break;
	}
	return { ...chat, toolCall: row.getAttribute("data-scroll-anchor")!.slice(2), after };
}

function chatOf(element: HTMLElement): Omit<AnswerPlace, "entry"> | undefined {
	const around = (name: string) => element.closest(`[${name}]`)?.getAttribute(name);
	const session = SESSIONS.map(around).find(Boolean);
	const conversation = around("data-transcript");
	if (!session || !conversation) return undefined;
	return { session: session as SessionId, conversation: conversation as ConversationKey };
}

/** `entry:<id>`, a stored message's scroll anchor (Pi Roam's `plugins/transcript/rows.ts`, `scrollAnchor`). */
function entryOf(row: Element | null): number | undefined {
	const entry = /^entry:(\d+)$/.exec(row?.getAttribute("data-scroll-anchor") ?? "")?.[1];
	return entry === undefined ? undefined : Number(entry);
}

/** An answer's time from its key, `a:<time>` (Pi Roam's `plugins/transcript/rows.ts`, `answerKey`). */
export function timeOf({ key }: AnswerFootProps["answer"]): number | undefined {
	const time = /^a:(\d+)$/.exec(key)?.[1];
	return time === undefined ? undefined : Number(time);
}
