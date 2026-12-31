// The models people set, each with its thinking level: Ultimate's, the coordinators' and one for each family of helpers.
// One setting for the whole Pi, which a project can override with its own.
import { admin, editor, method, nul, obj, oneOf, opt, type Static, union, viewer } from "@earendil-works/pi-roam/v1";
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

/** Faster than standard, for more of the plan: what OpenAI calls Fast and Ultrafast. */
export const Speed = oneOf("fast", "ultrafast");
export type Speed = Static<typeof Speed>;
/** `null`: standard. */
const RowSpeed = union([Speed, nul()]);
export const Speeds = obj(
	Object.fromEntries(ROW_NAMES.map((row) => [row, RowSpeed])) as Record<RowName, typeof RowSpeed>,
);
export type Speeds = Static<typeof Speeds>;
export const NO_SPEEDS = Object.fromEntries(ROW_NAMES.map((row) => [row, null])) as Speeds;

/** The provider whose models offer the speeds below: OpenAI's, through a ChatGPT sign-in (pi-ai's name for it). */
export const SPEEDS_PROVIDER = "OpenAI Codex";
/** Its request format, as pi-ai names it. */
export const SPEEDS_API = "openai-codex-responses";
/**
 * The speeds each model offers there, with how many times as fast it uses the plan's limits: OpenAI's Codex pricing,
 * "Speed multipliers", and the speeds its Codex service listed for each model on 31 Dec 2026. Ultrafast depends on the
 * plan; where it isn't offered the service answers at standard speed without a word.
 */
export const SPEEDS_OF: Readonly<Record<string, Readonly<Partial<Record<Speed, number>>>>> = {
	"gpt-6.3-astra": { fast: 2 },
	"gpt-6.2-astra": { fast: 2 },
	"gpt-6.2-sol": { fast: 2, ultrafast: 6 },
	"gpt-6.1-sol": { fast: 2.5 },
	"gpt-6.1-terra": { fast: 2.5 },
	"gpt-6-astra": { fast: 2.5 },
	"gpt-6-sol": { fast: 2.5 },
	"gpt-6-luna": { fast: 2.5 },
};
/** What the request carries for `speed`: the Codex service takes Fast by its old name, and refuses "fast". */
export const SERVICE_TIER: Readonly<Record<Speed, string>> = { fast: "priority", ultrafast: "ultrafast" };

/** How many times as fast `model` uses the plan at `speed`; none where it doesn't offer it. */
export const speedOf = (model: string, speed: Speed): number | undefined =>
	Object.hasOwn(SPEEDS_OF, model) ? SPEEDS_OF[model]![speed] : undefined;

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
	version: 4, // the speeds
	override: true,
	// Made by people alone. An agent changes one only as an owner who asks (`asked.ts`). And none in a session, whose maker is its Admin.
	make: { atLeast: editor, for: "people" },
	appliesOnlyBelow: true,
	// Hiding it at a place takes its models from the helpers there.
	placeAtLeast: { people: editor, agents: admin },
	state: { families: Families, speeds: Speeds },
	methods: {
		setFamily: method(obj({ family: oneOf(...ROW_NAMES), model: RowModel })),
		setSpeed: method(obj({ family: oneOf(...ROW_NAMES), speed: RowSpeed })),
	},
	ticks: {
		read: { label: messages.message("tickFamilies"), gives: ["families", "speeds"], atLeast: viewer },
		edit: {
			label: messages.message("tickSetFamilies"),
			gives: ["read", "setFamily", "setSpeed"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: obj({ families: Families, speeds: opt(Speeds) }),
	seed: { name: "Model families", input: { families: NO_FAMILIES, speeds: NO_SPEEDS } },
});
