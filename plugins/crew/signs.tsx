// The signs of the helpers' roles. Lucide, https://lucide.dev, ISC licence.
import type { ComponentType } from "react";
import { lucide } from "../shared/icons.tsx";
import type { RoleName } from "./roles.ts";

export const ROLE_SIGNS: Record<RoleName, ComponentType> = {
	reviewer: lucide("m9 11 3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"),
	tester: lucide("M9 3h6M10 3v6L4.5 18a2 2 0 0 0 1.8 3h11.4a2 2 0 0 0 1.8-3L14 9V3M7 15h10"),
	scout: lucide("M3 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0m18 10-4.3-4.3"),
	worker: lucide("m8 6-6 6 6 6m8-12 6 6-6 6"),
	designer: lucide("M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"),
};
/** Of a helper without one of these roles: a bot. */
export const HelperSign = lucide(
	"M12 8V4H8M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2m-4 6h2m16 0h2m-7-1v2m-6-2v2",
);

/** The sign of a helper with `role`. */
export const signOf = (role: string | undefined): ComponentType =>
	role !== undefined && Object.hasOwn(ROLE_SIGNS, role) ? ROLE_SIGNS[role as RoleName] : HelperSign;
