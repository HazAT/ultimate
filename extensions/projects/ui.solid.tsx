/** The Projects rail's and picker's points for other extensions' Solid code. Browser-safe. */
import type { JSX } from '@solidjs/web'
import { createRoot, createSignal } from 'solid-js'
import { definePoint } from '@/sdk/solid'
import { deadline } from '../../lib/timers.shared.ts'
import type { RunningProject } from './refs.ts'

const NAVIGATION_EXPIRY_MS = 15_000
const [openingUrl, setOpening] = createRoot(() => createSignal<string>())
let cancelOpening: (() => void) | undefined

/** The project URL this page is navigating to, while the sweep across the top shows it; undefined otherwise. */
export const opening = openingUrl

/** Shows the opening sweep and the rail's opening mark for `url` until the page leaves or 15 s pass; undefined ends it. */
export function openProject(url: string | undefined) {
  cancelOpening?.()
  setOpening(url)
  if (url) cancelOpening = deadline(NAVIGATION_EXPIRY_MS, () => setOpening())
}

/** A switch to another project's @ultimate: an empty `?conversation=` clears the saved selection and opens Agent. */
export { target as projectHref } from './links.web.ts'

/**
 * Whether the rail and the phone's picker button stay shown with fewer than two running projects. Any provider
 * answering true keeps them; without one they show from two projects on.
 */
export const RailKeepOpen = definePoint<null, boolean>('projects.rail-keep-open')

/**
 * What the rail shows below its running projects, collapsed (`wide: false`, the 44 px swatch column) or wide. Each
 * provider lays out its own rows in the rail's grid: a 44 px leading column, then the text.
 */
export const RailEnd = definePoint<{ wide: boolean }, JSX.Element>('projects.rail-end')

/**
 * Controls for one running project's row in the wide rail, such as a menu button, rendered inside the row's box
 * (`relative`, a `group/row`) after its link: position a trigger with `absolute`, and reveal it on
 * `group-hover/row:` and `group-focus-within/row:`. Anything in flow (an error, a confirmation) shows under the row.
 */
export const RowActions = definePoint<{ project: RunningProject }, JSX.Element>(
  'projects.row-actions',
)

/** One more choice in the Go to project picker, below the running projects. */
export type PickerItem = {
  /** Unique among the picker's choices; not a project URL. */
  value: string
  /** Its group's heading; items without one come last, with no heading. */
  group?: string
  /** What it shows and what search matches. */
  label: string
  /** More words search matches. */
  keywords?: readonly string[]
  /** A quiet second line, such as its folder. */
  detail?: string
  /** Shown in place of `detail` while it runs, such as "starting…". */
  status?: string
  /** Why its last run failed, shown under it until the next run. */
  error?: string
  /** Its leading mark: a stopped project's dashed swatch, or a plus. */
  mark: 'stopped' | 'new'
  /** Listed whatever the search. */
  always?: boolean
  /** The picker closes when it runs. */
  closes?: boolean
  disabled?: boolean
  /** Runs it, in the writer scope of the press that chose it. */
  run: () => unknown
}

/** More choices for the Go to project picker; each provider's list follows the running projects in provider order. */
export const PickerItems = definePoint<null, readonly PickerItem[]>('projects.picker-items')
