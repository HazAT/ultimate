Pick the interface and code fonts from the ⌘K command "Select font…", with a live preview, kept per browser.

Off by default; turn it on in the Extensions tab or with `"extensions": { "enable": ["fonts"] }`. The command binds no
hotkey.

Moving through the list previews a font, Enter keeps it, and Escape (or a click outside) closes the picker and puts
back a font you only previewed. Interface offers Inter (default), System, Segoe UI, Helvetica Neue, Avenir Next,
Roboto, Noto Sans and Ubuntu, all sans-serif with no serif fallback. Code offers Default (core's stack), SF Mono, Menlo,
Cascadia Mono, Consolas, Fira Code, Source Code Pro, DejaVu Sans Mono and Ubuntu Mono; a code font picked here has
ligatures off in code blocks and the review diff.

Only fonts this browser has are listed: the picker probes this fixed list of names locally by comparing text widths on
a canvas, and nothing leaves the browser. Safari, and Firefox with fingerprinting protection, show pages only the fonts
the system ships with, so fonts you installed yourself may not appear there.

The choice is kept in `localStorage` (`ultimate.font.sans`, `ultimate.font.mono`) and applied when the extension loads,
by setting `--font-sans` and `--font-mono` on `:root`, which every font rule reads. Picking Inter (default) or Default
removes the override.
