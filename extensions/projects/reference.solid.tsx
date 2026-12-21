import type { EntryRecord } from '@earendil-works/pi-durable'
import { Check, TextQuote } from '@lucide/solid'
import { createMemo, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  ROOT,
  cn,
  events,
  keepLast,
  parseProject,
  projectText,
  quoteText,
  showSurface,
  switchConversation,
  useAction,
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
