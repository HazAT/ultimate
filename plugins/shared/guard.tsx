// An error of ours costs the part it happened in, not the page: Pi Roam puts no error boundary around another plugin's
// component, so without this one bad card takes the whole coding app with it.
import { type MessageData, reportError } from "@earendil-works/pi-roam/v1";
import { useMessageText } from "@earendil-works/pi-roam/v1/web";
import { Component, type ComponentType, type ReactNode } from "react";

type Props = { readonly what: string; readonly fallback: ReactNode; readonly children: ReactNode };

export class Guard extends Component<Props, { readonly broken: boolean }> {
	state = { broken: false };
	static getDerivedStateFromError() {
		return { broken: true };
	}
	componentDidCatch(error: unknown) {
		reportError(`ultimate: ${this.props.what} failed`, error);
	}
	render() {
		return this.state.broken ? this.props.fallback : this.props.children;
	}
}

/** `Part`, with `Fallback` in its place once it failed; left out, nothing. */
export function guarded<P extends object>(what: string, Part: ComponentType<P>, Fallback?: ComponentType<P>) {
	return function Guarded(props: P) {
		return (
			<Guard fallback={Fallback === undefined ? null : <Fallback {...props} />} what={what}>
				<Part {...props} />
			</Guard>
		);
	};
}

/** What stands in for a part that failed: `words`, in the reader's language. */
export function Broken({ words }: { readonly words: MessageData }) {
	return <p data-ultimate-broken="">{useMessageText()(words)}</p>;
}

/** `Broken` as a `Fallback`. */
export const saying = (words: MessageData) => () => <Broken words={words} />;
