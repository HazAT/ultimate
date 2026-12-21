import type { EntryRecord } from '@earendil-works/pi-durable'
import { Check, FolderGit2, TextQuote } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import {
  ROOT,
  cn,
  events,
  insertIntoComposer,
  keepLast,
  parseProject,
  projectText,
  quoteText,
  showSurface,
  switchConversation,
  useAction,
  useConversationId,
  useCopy,
  visibleText,
} from '@/sdk/solid'
import type { LinkRenderer, ProjectReference } from '@/sdk/solid'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { ProjectSwatch } from '../sidebar/ui.solid.tsx'
import { reach } from './links.web.ts'
import { HereAction, ListAction } from './refs.ts'
import { openProject } from './ui.solid.tsx'

const useProjects = () =>
  useAction(ListAction, null, { conversation: ROOT, focus: true, onError: keepLast })
const useHere = () => useAction(HereAction, null, { conversation: ROOT })

export const ProjectLink: LinkRenderer = (props) => {
  const reference = createMemo(() => parseProject(props.href))
  return (
    <Show when={reference()} fallback={props.core}>
      {(named) => <ProjectChip reference={named()} />}
    </Show>
  )
}

function ProjectChip(props: { reference: ProjectReference }) {
  const list = useProjects()
  const here = useHere()
  const found = createMemo(() => {
    const projects = list.data()
    const address = here.data()
    if (projects && address) return reach(props.reference, projects, address, location)
    return { why: list.error() || here.error() ? 'project list unavailable' : undefined }
  })
  const link = () => {
    const result = found()
    return 'href' in result ? result : undefined
  }
  const why = () => {
    const result = found()
    return 'why' in result ? result.why : undefined
  }
  const machine = () => {
    const named = props.reference.machine
    return named === here.data()?.machine ? undefined : named
  }
  const open = (event: MouseEvent) => {
    const target = link()
    if (!target || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return
    const { conversation, entry } = props.reference
    if (!target.project.current || !conversation) {
      openProject(target.project.url)
      return
    }
    event.preventDefault()
    const id = parseConversationId(conversation)
    events.emit('messages:open', { conversation: id, entry })
    showSurface('agent')
    switchConversation(id)
  }
  const content = () => (
    <>
      <ProjectSwatch
        class={cn(
          'h-3 w-1 shrink-0 rounded-[1px]',
          why() && 'border border-dashed border-muted-foreground/60 bg-transparent!',
        )}
        family={list.data()?.map((project) => project.name)}
        folder={props.reference.project}
      />
      <span class="truncate">
        {props.reference.project}
        <Show when={machine()}>
          <span class="text-muted-foreground">@{machine()}</span>
        </Show>
      </span>
      <Show when={props.reference.conversation}>
        <span class="shrink-0 text-muted-foreground tabular-nums">
          #{props.reference.conversation}/{props.reference.entry}
        </span>
      </Show>
    </>
  )
  const chip =
    'inline-flex max-w-full min-w-0 items-center gap-1 rounded-sm bg-muted/60 px-1 align-bottom font-mono text-[0.7188rem] leading-5 no-underline'
  return (
    <Show
      when={link()}
      fallback={
        <span class={cn(chip, 'text-muted-foreground')} data-project-reference="unavailable">
          {content()}
          <Show when={why()}>
            <span class="shrink-0">· {why()}</span>
          </Show>
        </span>
      }
    >
      {(target) => (
        <a
          class={cn(chip, 'text-foreground transition-colors hover:bg-accent')}
          data-project-reference="reachable"
          href={target().href}
          onClick={open}
          title={`Open ${projectText(props.reference)}`}
        >
          {content()}
        </a>
      )}
    </Show>
  )
}

export function QuoteAction(props: { entry: EntryRecord; text: string }) {
  const here = useHere()
  const { copied, copy } = useCopy()
  const words = createMemo(() => visibleText(props.text))
  const by = () => (props.entry.model?.[0]?.role === 'user' ? 'user' : 'agent')
  return (
    <Show when={words()}>
      <Button
        aria-label={`Quote message #${props.entry.id}`}
        class="h-auto shrink-0 gap-1 rounded p-0.5 text-[0.6875rem] font-normal hover:text-foreground [&_svg]:size-3"
        data-quote-action={props.entry.id}
        disabled={!here.data()}
        onClick={() =>
          copy(
            quoteText(
              { ...here.data()!, conversation: props.entry.conversationId, entry: props.entry.id },
              by(),
              words(),
            ),
          )
        }
        size={null}
        title="Copy as a quote, to paste into any chat"
        variant={null}
      >
        <Show when={copied()} fallback={<TextQuote />}>
          <Check class="text-success" />
        </Show>
        <span class="min-w-[6ch] text-left">{copied() ? 'Copied' : 'Quote'}</span>
      </Button>
    </Show>
  )
}

export function ProjectButton() {
  const conversation = useConversationId()
  let trigger: HTMLElement | undefined
  let chosen = false
  return (
    <DropdownMenu
      onAction={(text) => {
        const id = conversation()
        if (id === undefined) return
        chosen = true
        insertIntoComposer(id, text)
      }}
      onOpenChange={(open) => {
        if (open) chosen = false
      }}
    >
      <DropdownMenuTrigger
        aria-label={`Name a project in conversation #${conversation()}`}
        class="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-open:bg-accent data-open:text-foreground pointer-coarse:size-9"
        ref={(element: HTMLElement) => (trigger = element)}
        disabled={conversation() === undefined}
        title="Name a project"
      >
        <FolderGit2 class="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        class="max-h-[min(var(--available-height),24rem)] w-64"
        finalFocus={() =>
          (chosen && trigger?.closest('[data-ui="composer"]')?.querySelector('textarea')) ||
          trigger ||
          null
        }
        side="top"
      >
        <Choices />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Choices() {
  const list = useProjects()
  const projects = () => list.data() ?? []
  const family = createMemo(() => projects().map((project) => project.name))
  const machines = createMemo(() => {
    const byText = new Map(
      projects().map((project) => [
        projectText({ project: project.name, machine: project.machine }),
        project,
      ]),
    )
    return [...Map.groupBy(byText, ([, project]) => project.machine)]
  })
  return (
    <Show
      when={projects().length}
      fallback={
        <p class="px-2 py-1.5 text-[0.75rem] text-muted-foreground">
          {list.error() ? 'Could not read the projects.' : 'Loading…'}
        </p>
      }
    >
      <For each={machines()} keyed={([machine]) => machine ?? ''}>
        {(group) => {
          const offline = () => group()[1].every(([, project]) => project.offline)
          return (
            <DropdownMenuGroup>
              <DropdownMenuLabel class="flex items-center gap-2 pt-2 pb-1 font-mono text-[0.6563rem] font-normal text-muted-foreground">
                <span class="truncate">{group()[0] ?? 'This machine'}</span>
                <Show when={offline()}>
                  <span class="ml-auto shrink-0">offline</span>
                </Show>
              </DropdownMenuLabel>
              <For each={group()[1]} keyed={([text]) => text}>
                {(choice) => (
                  <DropdownMenuItem
                    class="py-1 text-[0.8125rem] pointer-coarse:min-h-11"
                    value={choice()[0]}
                  >
                    <ProjectSwatch
                      class={cn(
                        'h-3.5 w-1.5 shrink-0 rounded-[2px]',
                        offline() &&
                          'border border-dashed border-muted-foreground/50 bg-transparent!',
                      )}
                      family={family()}
                      folder={choice()[1].name}
                    />
                    <span class={cn('truncate', offline() && 'text-muted-foreground')}>
                      {choice()[1].name}
                    </span>
                  </DropdownMenuItem>
                )}
              </For>
            </DropdownMenuGroup>
          )
        }}
      </For>
    </Show>
  )
}
