// The signs in the sidebar's column in one size. They come from several sets, each with its own room around what is drawn, so
// equal boxes look unequal: here the drawn part of each counts.
import { type ComponentType, useLayoutEffect, useRef } from "react";

/** How much of its box the drawn part fills; a wide or tall one a little more, as it is thinner. */
const FILLS = 0.8;

/** What `icon`'s view has to be for that, once per icon: `undefined` where it can't be measured. */
function viewOf(icon: SVGSVGElement): string | undefined {
	// Beside the page: in a closed drawer nothing has a size.
	const probe = icon.cloneNode(true) as SVGSVGElement;
	probe.style.cssText = "position: fixed; visibility: hidden";
	document.body.append(probe);
	const { x, y, width, height } = probe.getBBox();
	const { stroke, strokeWidth } = getComputedStyle(probe);
	probe.remove();
	if (width === 0 || height === 0) return undefined;
	const line = stroke === "none" ? 0 : Number.parseFloat(strokeWidth);
	const [wide, high] = [width + line, height + line];
	const side = Math.sqrt(Math.max(wide, high) * Math.sqrt(wide * high)) / FILLS;
	return `${x + width / 2 - side / 2} ${y + height / 2 - side / 2} ${side} ${side}`;
}

const made = new Map<ComponentType, ComponentType>();

/** `Icon` in that size: one component for each, as a new one would be drawn anew. */
export function even(Icon: ComponentType): ComponentType {
	const known = made.get(Icon);
	if (known !== undefined) return known;
	let view: string | undefined;
	function Even() {
		const box = useRef<HTMLSpanElement>(null);
		useLayoutEffect(() => {
			const icon = box.current?.querySelector("svg");
			if (!icon) return;
			view ??= viewOf(icon);
			if (view !== undefined) icon.setAttribute("viewBox", view);
		}, []);
		return (
			<span ref={box} style={{ display: "contents" }}>
				<Icon />
			</span>
		);
	}
	made.set(Icon, Even);
	return Even;
}
