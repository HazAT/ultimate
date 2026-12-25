import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { answerLayer } from "../shared/answer-foot.tsx";
import { guarded } from "../shared/guard.tsx";
import { ContextHint } from "./contract.web.ts";
import { AnswerFigures, MessageFigures } from "./message.tsx";
import { MessageFoot } from "./message-foot-part.ts";
import { messages } from "./messages.ts";
import { contextPlugin } from "./plugin.ts";
import { ContextRow } from "./row.tsx";

export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	host.serve(ContextHint, { compose: ([first]) => first?.value });
	// A part of the row, not a replacement of it: `ultimate.threads` replaces that (`ComposerFooterView`).
	composerPart(self, {
		slot: "footer",
		part: contextPlugin.id("row"),
		component: guarded("the context and costs under the message box", ContextRow),
	});
	answerLayer(host, "context", AnswerFigures);
	self.contribute(Components, [
		componentOf(MessageFoot, guarded("the context a message was sent into", MessageFigures)),
	]);
});
