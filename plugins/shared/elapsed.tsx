// How long something has run, counted while it is on the page: written into the element each second, without a render.
import { useEffect, useRef } from "react";
import { duration } from "./duration.ts";

export function Elapsed({ since, className }: { readonly since: number; readonly className?: string | undefined }) {
	const element = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		const write = () => {
			// Whole seconds: a tenth would stand still between two writes.
			const seconds = Math.max(0, Math.floor((Date.now() - since) / 1000));
			if (element.current !== null)
				element.current.textContent = seconds < 10 ? `${seconds}s` : duration(seconds * 1000);
		};
		write();
		const timer = setInterval(write, 1000);
		return () => clearInterval(timer);
	}, [since]);
	return <span className={className} ref={element} />;
}
