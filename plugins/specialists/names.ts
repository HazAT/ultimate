// The names of the tools here, for the agents' texts and the page's cards.
import { agentTool } from "@earendil-works/pi-roam/v1";
import { SpecialistsKind } from "./contract.ts";

export const ASK_ULTIMATE = "ask_ultimate";
export const REMEMBER = "remember_for_work";
export const RECALL = "work_memory";
export const COMMIT = "commit_files";
export const SET_SUBJECT = "set_subject";
/** @ultimate's tools. */
export const LOOK = agentTool(SpecialistsKind.name, "memory");
export const TASK = agentTool(SpecialistsKind.name, "task");
export const ASK_SPECIALIST = "ask_specialist";
