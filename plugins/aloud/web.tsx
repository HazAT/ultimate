import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { answerLayer, type LayerProps } from "../shared/answer-foot.tsx";
import { messages } from "./messages.ts";
import { ReadAloud } from "./read-aloud.tsx";

export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	answerLayer(host, "aloud", WithButton);
});

function WithButton({ BuiltIn, ...props }: LayerProps) {
	const quoteButton = (
		<>
			{props.quoteButton}
			<ReadAloud answer={props.answer} />
		</>
	);
	return <BuiltIn {...props} BuiltIn={BuiltIn} quoteButton={quoteButton} />;
}
