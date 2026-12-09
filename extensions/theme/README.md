The appearance of each browser: follow the device's light or dark theme, or keep an explicit light or dark one.

**System** follows `prefers-color-scheme` and switches with the device while the page is open (macOS Appearance "Auto"
goes light by day). "Toggle light and dark theme" picks the opposite of what is on screen as an explicit choice that
never moves on its own; "Follow the system theme" (shown while a choice is explicit) goes back to System. The shell keeps
the choice in `localStorage` (`ultimate.theme`) and applies it as the `dark` class; the script in `web/index.html` paints
the next load from it before modules run, and `web/src/sdk/theme.ts` owns the resolution. A fresh browser follows its
device; a `light` or `dark` stored before System existed stays as it is.
