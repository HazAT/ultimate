// When a marked answer counts as seen: once its end was on the reader's screen for a moment, whatever they opened the chat
// for. Pi Roam's own read mark is no measure for it: it passes over all that stands above the newest answer shown.
import { useEffect, useRef } from "react";
import { type LayerProps, timeOf } from "../shared/answer-foot.tsx";
import { useMarked } from "./read.ts";

/** How often is looked, in ms: an answer on its way past, or for the moment before the chat moves, isn't seen. */
const LOOK = 250;

/** The row under an answer, which stands at its end. */
export function Watched({ BuiltIn, ...props }: LayerProps) {
	const { marked } = useMarked();
	const { place, answer } = props;
	const at = timeOf(answer);
	const mine = marked?.filter((each) => each.session === place?.session && each.at === at).map(({ id }) => id) ?? [];
	return (
		<>
			{mine.length === 0 ? null : <Unseen ids={mine} />}
			<BuiltIn {...props} BuiltIn={BuiltIn} />
		</>
	);
}

function Unseen({ ids }: { readonly ids: string[] }) {
	const sign = useRef<HTMLSpanElement>(null);
	const { see } = useMarked();
	const asked = ids.join();
	useEffect(() => {
		let before = false;
		/** One telling at a time. Without a connection it stays under way, and one that failed is tried anew at the next look. */
		let telling = false;
		const timer = setInterval(() => {
			const now = isShown(sign.current?.parentElement);
			if (now && before && !telling) {
				telling = true;
				void see(asked.split(",")).finally(() => {
					telling = false;
				});
			}
			before = now;
		}, LOOK);
		return () => clearInterval(timer);
	}, [asked, see]);
	return <span data-ultimate-unseen="" hidden ref={sign} />;
}

/** Whether the start of `element` is in sight: on a page that shows, inside the window, with nothing over it. */
function isShown(element: Element | null | undefined): boolean {
	if (!element || document.visibilityState !== "visible") return false;
	const { left, top, height } = element.getBoundingClientRect();
	const found = document.elementFromPoint(left + 4, top + height / 2);
	return found !== null && element.contains(found);
}
