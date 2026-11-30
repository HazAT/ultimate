import type { ConversationId } from '@earendil-works/pi-durable'
import { createMemo, For, Show } from 'solid-js'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.solid.tsx'
import {
  cn,
  defineWebExtension,
  provide,
  useConversations,
  useExtensions,
  usePages,
  useStore,
  useSystem,
} from '@/sdk/solid'
import { RowEnd } from '../sidebar/ui.solid.tsx'
import { othersOf } from './people.web.ts'
import type { Person } from './people.web.ts'

const useOthers = () => {
  const pages = usePages()
  const shared = useStore((state) => state.shared)
  const viewer = useStore((state) => state.viewer)
  const user = useStore((state) => state.system?.machine.user ?? 'this machine')
  return createMemo(() => othersOf(pages(), shared(), viewer(), user()))
}

function Face(props: { person: Person; size: 'row' | 'bar' }) {
  return (
    <span
      class={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-sans leading-none font-semibold text-white ring-[1.5px] ring-sidebar transition-opacity duration-300 starting:opacity-0',
        props.size === 'row' ? 'size-3.5 text-[6.5px]' : 'size-[18px] text-[8px]',
        !props.person.visible && 'opacity-45',
      )}
      data-person={props.person.key || 'shared'}
      data-idle={props.person.visible ? undefined : 'true'}
      style={{ 'background-color': `oklch(0.6 0.13 ${props.person.hue})` }}
    >
      {props.person.initials}
    </span>
  )
}

function Faces(props: { people: readonly Person[]; size: 'row' | 'bar' }) {
  return (
    <span class="flex shrink-0 items-center">
      <For each={props.people} keyed={(person) => person.key}>
        {(person, index) => (
          <span class={index() > 0 ? '-ml-1' : undefined}>
            <Face person={person()} size={props.size} />
          </span>
        )}
      </For>
    </span>
  )
}

function useWhere() {
  const extensions = useExtensions()
  const conversations = useConversations()
  return (person: Person) => {
    if (person.surface && person.surface !== 'agent')
      for (const record of extensions())
        for (const surface of record.extension?.surfaces ?? [])
          if (surface.id === person.surface) return surface.title
    if (person.conversation === undefined) return 'Agent'
    const title = conversations().find((row) => row.id === person.conversation)?.title
    return title ? `${title} · #${person.conversation}` : `#${person.conversation}`
  }
}

const state = (person: Person) => (person.visible ? '' : ' · idle')

function RowFaces(props: { conversation: ConversationId }) {
  const others = useOthers()
  const here = createMemo(() =>
    others().filter(
      (person) =>
        person.conversation === props.conversation &&
        (!person.surface || person.surface === 'agent'),
    ),
  )
  return (
    <Show when={here().length}>
      <Tooltip>
        <TooltipTrigger
          aria-label={`${here()
            .map((person) => person.name + state(person))
            .join(', ')} on #${props.conversation}`}
          class="pointer-events-auto flex shrink-0 items-center"
          render={(trigger) => <span {...trigger} />}
        >
          <Faces people={here()} size="row" />
        </TooltipTrigger>
        <TooltipContent side="right">
          {here()
            .map((person) => `${person.name} is here${state(person)}`)
            .join(', ')}
        </TooltipContent>
      </Tooltip>
    </Show>
  )
}

function Stack() {
  const others = useOthers()
  const where = useWhere()
  const system = useSystem()
  return (
    <Show when={system() && others().length}>
      <Tooltip delay={200}>
        <TooltipTrigger
          aria-label={`Also here: ${others()
            .map((person) => `${person.name} on ${where(person)}${state(person)}`)
            .join(', ')}`}
          class="flex items-center"
          render={(trigger) => <span {...trigger} />}
        >
          <Faces people={others()} size="bar" />
        </TooltipTrigger>
        <TooltipContent class="font-mono text-[11px]" side="bottom">
          <ul class="flex flex-col gap-0.5">
            <For each={others()} keyed={(person) => person.key}>
              {(person) => (
                <li>
                  <span class="font-semibold">{person().name}</span> · {where(person())}
                  <Show when={!person().visible}>
                    <span class="opacity-60"> · idle</span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </TooltipContent>
      </Tooltip>
    </Show>
  )
}

export default defineWebExtension({
  slots: { 'titlebar.right': [{ component: Stack, order: -10, phone: true }] },
  provides: [provide(RowEnd, RowFaces)],
})
