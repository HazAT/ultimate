import type { ConversationId } from '@earendil-works/pi-durable'
import { FileDiff } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { defineWebExtension, openPanel, provide, useConversationId } from '@/sdk/solid'
import type { RootDocs } from '@/sdk/solid'
import { UnderRow } from '../sidebar/ui.solid.tsx'
import type { WorkspaceIndex } from '../workspaces/types.ts'
import { useBranchDiffReadAgainOnWorktreeChanges, useFileToReveal } from './changes.solid.tsx'
import { EditorLink } from '../coding-tools/ui.solid.tsx'
import { Counts, DiffBadge, DiffPanel } from './panel.solid.tsx'
import { SentReview, useBranchHref } from './review.solid.tsx'

const PANEL = 'diff'
const SIDEBAR_FILES = 3
const WORKSPACES = 'ultimate.workspaces'

const hasBranch = (conversation: { id: ConversationId }, docs: RootDocs) => {
  const state = (docs[WORKSPACES] as WorkspaceIndex | null | undefined)?.items[conversation.id]
    ?.state
  return state === 'ready' || state === 'removed'
}

function SidebarFiles(props: { id: ConversationId }) {
  const diff = useBranchDiffReadAgainOnWorktreeChanges(() => props.id)
  const [, setFocus] = useFileToReveal()
  const files = () => diff.data()?.files ?? []
  const href = useBranchHref(() => props.id)
  const show = (path?: string) => {
    if (path) setFocus({ conversation: props.id, path })
    openPanel(PANEL)
  }
  return (
    <Show when={diff.data()?.state === 'working' && files().length}>
      <ul class="flex flex-col pr-2 pb-0.5 pl-[30px]" data-diff-files={props.id}>
        <For each={files().slice(0, SIDEBAR_FILES)} keyed={(file) => file.path}>
          {(file) => (
            <li class="flex items-center gap-1">
              <Button
                aria-label={`Show the diff of ${file().path}`}
                class="flex h-4 min-w-0 flex-1 items-center gap-1.5 font-mono text-[0.625rem] leading-4 font-normal text-muted-foreground/80 hover:text-foreground"
                onClick={() => show(file().path)}
                size={null}
                title={file().path}
                variant={null}
              >
                <span class="min-w-0 flex-1 truncate text-left">
                  {file().path.slice(file().path.lastIndexOf('/') + 1)}
                </span>
                <Counts additions={file().additions} deletions={file().deletions} />
              </Button>
              <EditorLink
                class="size-4"
                href={file().status === 'deleted' ? undefined : href(file().path)}
                path={file().path}
              />
            </li>
          )}
        </For>
        <Show when={files().length > SIDEBAR_FILES}>
          <li>
            <Button
              aria-label={`Show all ${files().length} changed files`}
              class="h-4 font-mono text-[0.625rem] leading-4 font-normal text-muted-foreground/60 hover:text-foreground"
              onClick={() => show()}
              size={null}
              variant={null}
            >
              +{files().length - SIDEBAR_FILES} more
            </Button>
          </li>
        </Show>
      </ul>
    </Show>
  )
}

function UnderShownBranch(props: { conversation: ConversationId }) {
  const shown = useConversationId()
  return (
    <Show when={shown() === props.conversation}>
      <SidebarFiles id={props.conversation} />
    </Show>
  )
}

export default defineWebExtension({
  panels: [
    {
      id: PANEL,
      title: 'Diff',
      icon: FileDiff,
      component: DiffPanel,
      badge: DiffBadge,
      order: 0,
      when: hasBranch,
      docs: [WORKSPACES],
    },
  ],
  commands: [
    {
      id: 'diff.open',
      title: "Show the branch's diff",
      opens: true,
      when: (context) => context.conversationId !== undefined,
      run: (context) => context.openPanel(PANEL),
    },
  ],
  entries: { 'pi.user': SentReview },
  provides: [provide(UnderRow, UnderShownBranch)],
})
