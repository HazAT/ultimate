// The models people set, each with its thinking level: Ultimate's, the coordinators' and one for each family of helpers.
// One setting for the whole Pi, which a project can override with its own.
import { admin, editor, method, nul, obj, oneOf, type Static, union, viewer } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { FAMILY_NAMES, type FamilyName } from "../agent/contract.families.ts";
import { messages } from "./messages.ts";
import { crewPlugin } from "./plugin.ts";
import type { RoleName } from "./roles.ts";

export { FAMILY_NAMES, type FamilyName };

/** The agents people talk to, the model a coordinator moves to when its own isn't available, then the helpers' families: the setting's rows. */
export const ROW_NAMES = ["ultimate", "coordinator", "coordinatorFallback", ...FAMILY_NAMES] as const;
export type RowName = (typeof ROW_NAMES)[number];

/**
 * `null`: Ultimate keeps the model its session has; a coordinator or helper starts on the model of whoever starts it; a
 * coordinator whose model isn't available stops.
 */
const RowModel = union([ModelChoice, nul()]);
export const FAMILY_FIELDS = {
	ultimate: RowModel,
	coordinator: RowModel,
	coordinatorFallback: RowModel,
	review: RowModel,
	fast: RowModel,
	tiny: RowModel,
	design: RowModel,
};
export const Families = obj(FAMILY_FIELDS);
export type Families = Static<typeof Families>;
export const NO_FAMILIES: Families = {
	ultimate: null,
	coordinator: null,
	coordinatorFallback: null,
	review: null,
	fast: null,
	tiny: null,
	design: null,
};

const FAMILY_OF: Readonly<Record<RoleName, FamilyName>> = {
	reviewer: "review",
	worker: "fast",
	tester: "review", // it watches recordings: the family that reads closely
	scout: "tiny",
	designer: "design",
};

/** The family of the shipped helper `name`; none for @ultimate and a coordinator. A project's own says its in its file. */
export const familyOf = (name: string): FamilyName | undefined =>
	Object.hasOwn(FAMILY_OF, name) ? FAMILY_OF[name as RoleName] : undefined;

/** The helpers of `family`. */
export const helpersIn = (family: FamilyName) =>
	Object.entries(FAMILY_OF).flatMap(([name, of]) => (of === family ? [name] : []));

export const FamiliesKind = crewPlugin.thing("families", {
	version: 3, // the coordinators' fallback
	override: true,
	// Made by people alone. An agent changes one only as an owner who asks (`asked.ts`). And none in a session, whose maker is its Admin.
	make: { atLeast: editor, for: "people" },
	appliesOnlyBelow: true,
	// Hiding it at a place takes its models from the helpers there.
	placeAtLeast: { people: editor, agents: admin },
	state: { families: Families },
	methods: { setFamily: method(obj({ family: oneOf(...ROW_NAMES), model: RowModel })) },
	ticks: {
		read: { label: messages.message("tickFamilies"), gives: ["families"], atLeast: viewer },
		edit: {
			label: messages.message("tickSetFamilies"),
			gives: ["read", "setFamily"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: obj({ families: Families }),
	seed: { name: "Model families", input: { families: NO_FAMILIES } },
});
