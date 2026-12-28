// Why a specialist's chat lists no skill, for the details of its context (`ultimate.context`): it is told only of those its file names.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SkillsWhyProps } from "../context/contract.web.ts";
import { messages } from "./messages.ts";
import { useSpecialistOf } from "./use-specialist.ts";

export function NoSkills({ session, children }: SkillsWhyProps) {
	const { t } = useMessages(messages);
	const specialist = useSpecialistOf(session);
	const named = typeof specialist === "object" ? specialist.is?.skills : undefined;
	if (named === undefined) return children(undefined);
	return children(named.length === 0 ? t("toldOnly") : t("toldMissing", named.join(", ")));
}
