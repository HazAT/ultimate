# Project sidebar

Group local projects into sections, set a color or icon for each project and open stopped projects from the rail.

## Enable

Enable `project-sidebar` in Extensions with Projects and Launcher enabled. It replaces the desktop and tablet rail.
Disable it to return to the standard rail. The project picker still lists remote machines.

## Organize projects

Hover or focus the rail to expand it. Pin it to keep it open. Use **Add section** to make a group.
Drag a handle onto a project to place it before that row, or onto a section heading to append it.
Select a swatch for keyboard moves, color and icon controls. Icons can be PNG, JPEG or WebP up to 64 KiB.
Removing a section moves its projects to General.

Use **New project** to open Launcher's folder and clone dialog. On the host, selecting a stopped project's name
wakes it through Launcher without changing its trust decision. Over the tailnet, links go to published instances only.

The local registry supplies project paths. The layout is shared across instances in
`~/.ultimate/project-sidebar.json`. Projects that disappear from the registry keep their saved positions.
