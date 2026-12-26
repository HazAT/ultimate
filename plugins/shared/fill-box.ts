// Words that a press puts into the message box, for the person to finish and send. For parts of the message box.
import { Composer } from "@earendil-works/elanor-react";
import { useRef } from "react";

export function useFill(): (words: string) => void {
	const box = Composer.useActions();
	const last = useRef<string>(undefined);
	return (words) => {
		// Another press takes back the one before, but never what the person wrote.
		if (last.current !== undefined && box.getValue().join("") === last.current) box.undo();
		const wasEmpty = box.getValue().length === 0;
		box.insert(words, { space: true });
		last.current = wasEmpty ? words : undefined;
		// On a touch screen the keyboard comes only for a sentence to finish, as it covers what was pressed.
		if (words.endsWith(" ") || !matchMedia("(pointer: coarse)").matches) box.focus({ at: "caret" });
	};
}
