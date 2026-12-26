// The families of models people can set beside Ultimate's and the coordinators' (`ultimate.crew`), as a project's own files name
// them. Data only, for any host.
export const FAMILY_NAMES = ["review", "fast", "tiny", "design"] as const;
export type FamilyName = (typeof FAMILY_NAMES)[number];
