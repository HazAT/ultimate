/** Workspaces for other extensions' browser code: each conversation's checkout, Info's summary and a landing's links. */
import { ArrowUpRight } from '@lucide/solid'
import { Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { ROOT, cn, plural, useAction, useDocOf } from '@/sdk/solid'
import { GithubAction, RepoAction, WorkspacesDoc } from './refs.ts'
import type { Workspace, WorkspaceIndex } from './types.ts'

export {
  CheckRan,
  InfoAction,
  IsolationAction,
  LanderReportEntry,
  PendingAction,
  ProgressAction,
  SubmissionLanded,
  WorkspacesDoc,
} from './refs.ts'
export type { LandedData } from './refs.ts'
export { Open } from './landing.solid.tsx'
export { Workspaces, useWorkspacesMeta } from './panel.solid.tsx'

const noWorkspaces: WorkspaceIndex = {
  items: {},
  queue: [],
  landers: {},
  landerConversations: {},
  results: {},
}

/** Every conversation's checkout, the lander queue and the landers, from the root's `ultimate.workspaces`. */
export function useWorkspaceIndex() {
  const index = useDocOf(() => ROOT, WorkspacesDoc)
  return () => index() ?? noWorkspaces
}

/** What a checkout's state reads as: `Setting up…`, `Ready`, `Setup failed` or `Removed`. */
export const stateLabel = (workspace: Workspace) =>
  ({ preparing: 'Setting up…', ready: 'Ready', failed: 'Setup failed', removed: 'Removed' })[
    workspace.state
  ]

const short = (range: string) => range.replace(/\b([0-9a-f]{7})[0-9a-f]{33}\b/g, '$1')

/** The project's GitHub `owner/repo`, null when `origin` is not on GitHub, undefined until known. */
export function useGithubRepo() {
  const repo = useAction(GithubAction, null, { conversation: ROOT })
  return repo.data
}

/** The project's GitHub repository and its visibility, null when `origin` is not on GitHub. */
export function useProjectRepo() {
  return useAction(RepoAction, null, { conversation: ROOT }).data
}

function External(props: {
  href: string
  label: string
  class?: string
  card?: number
  name?: string
}) {
  return (
    <Button
      aria-label={
        props.name
          ? `Compare on DiffsHub: ${props.name}`
          : `Compare ${props.card === undefined ? '' : `landing #${props.card}: `}${short(props.href)} on DiffsHub`
      }
      class={cn(
        'h-auto shrink-0 gap-0.5 p-0 font-[inherit] text-[length:inherit] font-normal hover:text-foreground hover:underline',
        props.class,
      )}
      render={(link) => (
        <a {...link} href={props.href} rel="noreferrer" target="_blank">
          {props.label}
          <ArrowUpRight class="size-2.5 opacity-60" />
        </a>
      )}
      size={null}
      title={`Compare on DiffsHub: ${props.href.replace(/^https:\/\/diffshub\.com\//, '')}`}
      variant={null}
    />
  )
}

/**
 * `N commits`: a DiffsHub link at `href`, or plain text. `card` names the landing it belongs to; `name`
 * (`sidebar landing #N`) names the link instead where the same landing shows twice on a page.
 */
export function CommitCount(props: {
  count: number
  card?: number
  name?: string
  href?: string
  class?: string
}) {
  const label = () => plural(props.count, 'commit')
  return (
    <Show fallback={<span class={cn('shrink-0', props.class)}>{label()}</span>} when={props.href}>
      {(href) => (
        <External
          card={props.card}
          class={props.class}
          name={props.name}
          href={href()}
          label={label()}
        />
      )}
    </Show>
  )
}
