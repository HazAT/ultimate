import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { answerLayer } from "../shared/answer-foot.tsx";
import { guarded } from "../shared/guard.tsx";
import { NextBelow } from "./changes.tsx";
import { CardFigures, ContextHint, MessageTag, SkillsWhy } from "./contract.web.ts";
import { AnswerFigures, CardFigures as CardFiguresImpl, MessageFigures } from "./message.tsx";
import { MessageFoot } from "./message-foot-part.ts";
import { messages } from "./messages.ts";
import { contextPlugin } from "./plugin.ts";
import { ContextRow } from "./row.tsx";

export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	host.serve(ContextHint, { compose: ([first]) => first?.value });
	host.serve(SkillsWhy, { compose: ([first]) => first?.value });
	host.serve(MessageTag, { compose: ([first]) => first?.value });
	// A part of the row, not a replacement of it: `ultimate.threads` replaces that (`ComposerFooterView`).
	composerPart(self, {
		slot: "footer",
		part: contextPlugin.id("row"),
		component: guarded("the context and costs under the message box", ContextRow),
	});
	composerPart(self, {
		slot: "below",
		part: contextPlugin.id("next"),
		component: guarded("the model of the next answer", NextBelow),
	});
	answerLayer(host, "context", AnswerFigures);
	self.contribute(Components, [
		componentOf(MessageFoot, guarded("the context a message was sent into", MessageFigures)),
		componentOf(CardFigures, guarded("the figures under a question", CardFiguresImpl)),
	]);
});
