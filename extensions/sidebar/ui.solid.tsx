/** The sidebar's parts for other extensions' Solid code: a project's colour swatch and its GitHub label. */
import { Lock } from '@lucide/solid'
import { Show } from 'solid-js'
import { cn } from '@/sdk/solid'
import type { GithubRepo } from '../workspaces/refs.ts'
import { githubMarkPath, isHiddenRepo, swatchClass, swatchStyle } from './colour.web.ts'

export { stemOf } from './colour.web.ts'
/**
 * Concluding a conversation from a row: `request` concludes it with `conclude`, or first opens `ConcludeDialog` when it
 * holds unlanded work or `stops` names work that would end. `keeps` adds what carries on to that dialog's text.
 * `request` shows its failure as a notification, the dialog's own in the dialog.
 */
export { useConclude } from './conclude.solid.tsx'
/** The dialog of one `useConclude`; `finalFocus` picks where focus goes when it closes. */
export { ConcludeDialog } from './conclude.solid.tsx'
/** Whether a preview started by this conversation is running, provided by `instance`. */
export { PreviewUp } from './points.web.ts'
/** Rows nested under @ultimate's row, in discovery order; the input names @ultimate's conversation when it exists. */
export { UnderUltimate } from './points.web.ts'
/** Rows nested under one conversation's own row (a standing agent, a root, or a branch in its tree or In flight), above its sub-agents. */
export { UnderRow } from './points.web.ts'
/** Conversations hidden from the top-level lists; the sidebar takes the union of the providers' sets. */
export { Unlisted } from './points.web.ts'

/** Folder `folder`'s colour, shaded apart from its `family` (the other folders shown beside it), as the sidebar draws it. */
export function ProjectSwatch(props: {
  folder: string
  family?: readonly string[]
  class?: string
}) {
  return (
    <span
      aria-hidden="true"
      class={cn(swatchClass, props.class)}
      data-project-swatch={props.folder}
      style={swatchStyle(props.folder, props.family)}
    />
  )
}

/** A GitHub `owner/repo`, with a lock when it is private or internal. */
export function RepoLabel(props: {
  repo: Pick<GithubRepo, 'name' | 'visibility'>
  class?: string
}) {
  return (
    <span class={cn('flex min-w-0 items-center gap-1', props.class)}>
      <svg
        aria-hidden="true"
        class="size-2.5 shrink-0 opacity-70"
        fill="currentColor"
        viewBox="0 0 16 16"
      >
        <path d={githubMarkPath} />
      </svg>
      <span class="truncate">{props.repo.name}</span>
      <Show when={isHiddenRepo(props.repo.visibility)}>
        <Lock aria-label={props.repo.visibility} class="size-2.5 shrink-0 text-muted-foreground" />
      </Show>
    </span>
  )
}
