// For other plugins' pages: a place in the bar along the bottom.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ComponentType } from "react";
import { barPlugin } from "./plugin.ts";

/** `project`: the one the page is in; `undefined` above all projects. */
export type BarItemProps = { readonly project: WorkspaceId | undefined };

export type BarItem = {
	readonly id: string;
	readonly side: "left" | "right";
	/** From the outer edge inwards. On the left, what doesn't fit goes behind ⋯, the highest first; the right always stays, below 5 even outside ⋯. */
	readonly order: number;
	/** Whether it stays on a phone; else it is behind ⋯ there. */
	readonly phone?: boolean;
	readonly component: ComponentType<BarItemProps>;
};

export const BarItems = barPlugin.registry<readonly BarItem[], readonly BarItem[]>("items", { version: 1 });
