import { ChevronRight } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { StatusPopoverTrigger } from '@/components/ui/status-trigger.solid.tsx'
import {
  cn,
  defineWebExtension,
  formatTokens,
  keepLast,
  provide,
  useAction,
  useAgent,
  useDoc,
  useEvent,
} from '@/sdk/solid'
import { familyColor, familyTitle } from '../../lib/families.shared.ts'
import { ContextDoc } from '../conversations/refs.ts'
import { FamilyDot, useConversationFamily } from '../models/ui.solid.tsx'
import { CompactionCard, OPEN_BREAKDOWN, SystemChange } from './change.solid.tsx'
import { PromptAction } from './refs.ts'
import type { Part, Prompt } from './refs.ts'
import { HandoffPrompt } from '../messages/ui.solid.tsx'

const sum = (parts: Part[]) => parts.reduce((total, part) => total + part.tokens, 0)
const tone = (percent: number) =>
  percent > 90 ? 'text-error' : percent > 70 ? 'text-warning' : undefined

function Row(props: { group: string; part: Part }) {
  return (
    <Collapsible class="group/part">
      <CollapsibleTrigger
        aria-label={`${props.group} ${props.part.name}`}
        class="flex h-6 w-full items-center gap-2 px-3 text-left hover:bg-accent/40"
      >
        <ChevronRight class="size-3 shrink-0 text-muted-foreground/70 transition-transform group-data-open/part:rotate-90" />
        <span class="w-40 shrink-0 truncate text-foreground/85">{props.part.name}</span>
        <span class="min-w-0 flex-1 truncate text-muted-foreground/70">{props.part.hint}</span>
        <span class="w-12 shrink-0 text-right text-muted-foreground tabular-nums">
          {formatTokens(props.part.tokens)}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <pre class="mx-3 my-1 max-h-80 overflow-auto rounded-sm bg-muted/40 p-2 text-[11px] leading-4 whitespace-pre-wrap text-foreground/80">
          {props.part.text}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  )
}

function Rows(props: { title: string; parts: Part[] }) {
  return (
    <Show when={props.parts.length > 0}>
      <div class="flex items-baseline gap-2 px-3 pt-3 pb-1">
        <span class="section-label">{props.title}</span>
        <span class="text-muted-foreground/70">{props.parts.length}</span>
        <span class="ml-auto text-foreground/85 tabular-nums">
          {formatTokens(sum(props.parts))}
        </span>
      </div>
      <For each={props.parts} keyed={(part) => part.name}>
        {(part) => <Row group={props.title} part={part()} />}
      </For>
    </Show>
  )
}

function Parts(props: { prompt: Prompt }) {
  return (
    <>
      <Rows parts={props.prompt.sections} title="System prompt" />
      <Rows parts={props.prompt.skills} title="Skills" />
      <Rows parts={props.prompt.tools} title="Tools" />
    </>
  )
}

function FirstPrompt(props: { entry: number }) {
  const prompt = useAction(PromptAction, () => ({ at: props.entry }), { onError: keepLast })
  return (
    <Show
      when={prompt.data()}
      fallback={
        <p class="px-3 pt-2 text-muted-foreground/70">
          {prompt.error() ? 'Could not read the prompt' : 'Reading the prompt…'}
        </p>
      }
    >
      {(shown) => <Parts prompt={shown()} />}
    </Show>
  )
}

function Breakdown() {
  const agent = useAgent()
  const family = useConversationFamily()
  const usage = useDoc(ContextDoc)
  const prompt = useAction(PromptAction, null, { onError: keepLast, on: () => usage()?.entry })
  return (
    <>
      <div class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 px-3 py-2.5 text-muted-foreground">
        <Show when={family()}>
          {(shown) => (
            <>
              <span>family</span>
              <span class="flex items-center gap-1.5" style={{ color: familyColor(shown().color) }}>
                <FamilyDot color={shown().color} />
                {familyTitle(shown().name)}
              </span>
            </>
          )}
        </Show>
        <span>model</span>
        <span class="truncate text-foreground/85">
          {agent().model ? `${agent().model!.provider}/${agent().model!.modelId}` : 'none'}
          {agent().thinkingLevel ? ` · ${agent().thinkingLevel}` : ''}
        </span>
        <Show when={usage()?.window}>
          {(window) => (
            <>
              <span>context</span>
              <span class="text-foreground/85 tabular-nums">
                {usage()?.tokens === undefined
                  ? `? of ${window().toLocaleString()} tokens`
                  : `${usage()!.estimated ? 'about ' : ''}${usage()!.tokens!.toLocaleString()} of ${window().toLocaleString()} tokens`}
              </span>
            </>
          )}
        </Show>
      </div>
      <div class="max-h-[70vh] overflow-y-auto border-t border-border/70 pb-2">
        <Show
          when={prompt.data()}
          fallback={
            <p class="px-3 pt-3 text-muted-foreground/70">
              {prompt.error() ? 'Could not read the prompt' : 'Reading the prompt…'}
            </p>
          }
        >
          {(shown) => <Parts prompt={shown()} />}
        </Show>
        <p class="px-3 pt-2 font-sans text-[11.5px] text-muted-foreground/70">
          The current context, estimated at 3.5 characters per token.
        </p>
      </div>
    </>
  )
}

function AgentContext() {
  const [open, setOpen] = createSignal(false)
  useEvent(OPEN_BREAKDOWN, () => setOpen(true))
  const agent = useAgent()
  const family = useConversationFamily()
  const usage = useDoc(ContextDoc)
  const percent = () => usage()?.percent
  return (
    <Show when={agent().model}>
      {(model) => (
        <Popover onOpenChange={setOpen} open={open()}>
          <StatusPopoverTrigger
            aria-label="Agent context"
            class="mx-0 h-7 px-2 font-mono text-[11.5px] text-muted-foreground"
          >
            <Show when={family()}>
              {(shown) => (
                <span
                  class="flex items-center gap-1.5"
                  style={{ color: familyColor(shown().color) }}
                >
                  <FamilyDot color={shown().color} />
                  <span class="max-md:hidden">{familyTitle(shown().name)}</span>
                </span>
              )}
            </Show>
            <span
              class="max-w-56 truncate max-md:hidden"
              style={{ color: family() ? familyColor(family()!.color) : undefined }}
            >
              {model().modelId}
            </span>
            <Show when={agent().thinkingLevel}>
              <span class="text-muted-foreground/70 max-md:hidden">{agent().thinkingLevel}</span>
            </Show>
            <Show when={usage()?.window}>
              {(window) => (
                <span class={cn('flex items-center gap-1.5 tabular-nums', tone(percent() ?? 0))}>
                  <span class="relative h-1.5 w-6 overflow-hidden rounded-full bg-muted">
                    <span
                      class="absolute inset-y-0 left-0 rounded-full bg-current opacity-70"
                      style={{ width: `${Math.min(100, percent() ?? 0)}%` }}
                    />
                  </span>
                  {percent() === undefined ? '?' : `${percent()!.toFixed(0)}%`}
                  <span class="text-muted-foreground/70 max-md:hidden">
                    {usage()?.tokens === undefined ? '' : formatTokens(usage()!.tokens!)}/
                    {formatTokens(window())}
                  </span>
                </span>
              )}
            </Show>
          </StatusPopoverTrigger>
          <PopoverContent
            align="end"
            class="w-[34rem] max-w-[calc(100vw-1rem)] p-0 font-mono text-[11.5px]"
          >
            <Breakdown />
          </PopoverContent>
        </Popover>
      )}
    </Show>
  )
}

export default defineWebExtension({
  slots: { 'header.right': [{ component: AgentContext, order: -1 }] },
  entries: { 'pi.compaction': CompactionCard, 'pi.system': SystemChange },
  provides: [provide(HandoffPrompt, FirstPrompt)],
})
