/** Settings for other extensions' Solid code: add a section to the Settings page, and open the page at one. */

/**
 * A section of the Settings page: `id` (stable, kept in the open sections' UI state), `title`, `order` (lower first),
 * a one-line `summary` shown beside the title, and the `body` shown when it is open. Provide it from `web.solid.tsx`
 * with `settingsSection({...})`.
 */
export type { Section } from './points.web.ts'
export { SettingsSection, settingsSection } from './points.web.ts'
/** Shows the Settings page; with an `id`, opens that section and scrolls it into view. */
export { openSettings } from './points.web.ts'
