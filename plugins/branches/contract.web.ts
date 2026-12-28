// For other plugins' pages: how a branch is named and coloured wherever it shows, on which machine work runs, who started it,
// whose session one is, what one waits for, what a branch asks an owner, which sessions of branches a reader may open, the
// key to its changes, the sign of a project, and the card a chat that is no branch's starts with.
export { ChangesKey } from "./changes-key.tsx";
export { StartCard } from "./handoff-card.tsx";
export { CoordinatorSign, hueClass, Label, Sign, TiledLabel } from "./label.tsx";
export { type Elsewhere, isAway, type Machines, OnMachine, useElsewhere } from "./on-machine.tsx";
export { type ProjectLook, ProjectSign, useProjectLooks } from "./project-sign.tsx";
export { LandingApproval, StoppedRequest } from "./request.ts";
export { SessionsNow } from "./sidebar.ts";
export { Starter, useIsUltimate, useUltimateOf } from "./starter.tsx";
export { useStopReason } from "./stop-reason.ts";
export { SideSign, UltimateName, UltimateSign, ultimateSignOf, useProject, Wordmark } from "./ultimate-name.tsx";
export { useBranchOf } from "./use-branch.ts";
export { useWaitsFor, WaitsRow } from "./waits-row.tsx";
