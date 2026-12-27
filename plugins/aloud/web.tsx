import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { answerLayer, type LayerProps } from "../shared/answer-foot.tsx";
import { messages } from "./messages.ts";
import { ReadAloud } from "./read-aloud.tsx";

export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	answerLayer(host, "aloud", WithKey);
});

function WithKey({ BuiltIn, ...props }: LayerProps) {
	const quoteButton = (
		<>
			{props.quoteButton}
			{props.place === undefined ? null : <ReadAloud answer={props.answer} place={props.place} />}
		</>
	);
	return <BuiltIn {...props} BuiltIn={BuiltIn} quoteButton={quoteButton} />;
}
