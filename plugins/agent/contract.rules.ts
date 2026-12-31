// For a session's worker: what the rules of `../shared/rule.ts` may ask of a cheap model, and where they note that they
// fired. Declared by the core, which every plugin with rules stands on; `ultimate.functions` gives it, as it gives
// automations' `Judges`. Without that plugin a rule with a model lets everything pass, and firings are noted nowhere.
import type { RuleHelp } from "../shared/rule.ts";
import { agentPlugin } from "./plugin.ts";

export const RuleHelpers = agentPlugin.registry<RuleHelp, RuleHelp | undefined>("rule-help", { version: 1 });
