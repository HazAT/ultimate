import type { SystemMessage } from '@earendil-works/pi-ai'
import { estimateTextTokens } from '@earendil-works/pi-ai/utils/estimate'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { ChevronRight } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import {
  defineWebExtension,
  formatTokens,
  useConversationId,
  useConversationSummary,
  useTranscript,
} from '@/sdk/solid'

type Part = { name: string; tokens: number; hint: string }

const systemOf = (entry: EntryRecord | undefined): SystemMessage | undefined => {
  const message = entry?.model?.[0]
  return entry?.kind === 'pi.system' && message?.role === 'system' ? message : undefined
}
const startsContext = (entry: EntryRecord) =>
  entry.kind === 'pi.reset' || entry.kind === 'pi.compaction'
const firstLine = (text: string) =>
  text
    .split('\n')
    .map((line) => line.replace(/^[#>*\-\s]+/, '').trim())
    .find((line) => line && !line.startsWith('<')) ?? ''

function startPrompt(entries: readonly EntryRecord[], id: number | undefined) {
  const own = Math.max(
    0,
    entries.findIndex((entry) => entry.conversationId === id),
  )
  let last = own
  while (last + 1 < entries.length && !entries[last + 1].model?.some((m) => m.role === 'assistant'))
    last++
  let from = own
  while (from > 0 && !startsContext(entries[from])) from--
  const sections = new Map<string, string>()
  const tools = new Map<string, NonNullable<SystemMessage['toolsAdded']>[number]>()
  for (const entry of entries.slice(from, last + 1)) {
    const message = systemOf(entry)
    if (!message) continue
    for (const [key, value] of Object.entries(message.sections ?? {}))
      if (value === null) sections.delete(key)
      else sections.set(key, value)
    for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name)
    for (const tool of message.toolsAdded ?? []) tools.set(tool.name, tool)
  }
  if (sections.size === 0 && tools.size === 0) return undefined
  const parts = {
    sections: [...sections].map(([name, text]) => ({
      name,
      tokens: estimateTextTokens(text),
      hint: firstLine(text),
    })),
    tools: [...tools.values()].map((tool) => ({
      name: tool.name,
      tokens: estimateTextTokens(JSON.stringify(tool)),
      hint: tool.description.split('\n')[0],
    })),
  }
  const sum = (items: Part[]) => items.reduce((total, item) => total + item.tokens, 0)
  return { ...parts, prompt: sum(parts.sections), tool: sum(parts.tools) }
}

function Rows(props: { title: string; parts: Part[]; tokens: number }) {
  return (
    <>
      <div class="flex items-baseline gap-2 px-3 pt-3 pb-1">
        <span class="section-label">{props.title}</span>
        <span class="text-muted-foreground/70">{props.parts.length}</span>
        <span class="ml-auto text-foreground/85 tabular-nums">{formatTokens(props.tokens)}</span>
      </div>
      <For each={props.parts} keyed={(part) => part.name}>
        {(part) => (
          <div class="flex h-6 items-center gap-2 px-3">
            <span class="w-44 shrink-0 truncate text-foreground/85">{part().name}</span>
            <span class="min-w-0 flex-1 truncate text-muted-foreground/70">{part().hint}</span>
            <span class="w-12 shrink-0 text-right text-muted-foreground tabular-nums">
              {formatTokens(part().tokens)}
            </span>
          </div>
        )}
      </For>
    </>
  )
}

function Start() {
  const entries = useTranscript()
  const id = useConversationId()
  const summary = useConversationSummary(id)
  const prompt = createMemo(() => startPrompt(entries(), id()))
  const agent = () => {
    const title = summary()?.title
    return title?.startsWith('@') ? title : (summary()?.label ?? 'agent')
  }
  return (
    <Show when={prompt()}>
      {(shown) => (
        <Collapsible
          class="group/context rounded-md border border-border/70 bg-card/40 font-mono text-[11.5px] max-md:hidden"
          data-context-header="start"
          data-ui="turn-header"
        >
          <CollapsibleTrigger
            aria-label={`Toggle start context #${id()}`}
            class="flex h-8 w-full items-center gap-2 px-2.5 text-left text-muted-foreground transition-colors hover:bg-accent/40"
          >
            <ChevronRight class="size-3 shrink-0 text-muted-foreground/70 transition-transform group-data-open/context:rotate-90" />
            <span class="truncate text-foreground/90">{agent()}</span>
            <span class="ml-auto shrink-0">
              {`${shown().sections.length} sections · ${shown().tools.length} tools`}
            </span>
            <span class="shrink-0 text-foreground/85 tabular-nums">
              {formatTokens(shown().prompt + shown().tool)}
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent class="border-t border-border/70 pb-2">
            <Rows parts={shown().sections} title="System prompt" tokens={shown().prompt} />
            <Rows parts={shown().tools} title="Tools" tokens={shown().tool} />
            <p class="px-3 pt-2 font-sans text-[11.5px] text-muted-foreground/70">
              Estimates at 3.5 characters per token.
            </p>
          </CollapsibleContent>
        </Collapsible>
      )}
    </Show>
  )
}

export default defineWebExtension({ slots: { 'transcript.start': [Start] } })
