import { ChevronRight, CircleAlert } from '@lucide/solid'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { renderEntry } from '@/sdk/solid'
import { WatchFailedEntry } from './entries.shared.ts'

const summary = (message: string) => {
  const [, folder, code] = /^Cannot watch (.+?): (\w+)?/.exec(message) ?? []
  return [code, folder?.split('/').at(-1)].filter(Boolean).join(' · ')
}

export const WatchFailed = renderEntry(WatchFailedEntry, (props) => (
  <Collapsible class="group/watch min-w-0 rounded-md border border-border border-l-2 border-l-destructive/60 bg-muted/20">
    <CollapsibleTrigger
      aria-label="Toggle watch failure details"
      class="flex w-full items-center gap-2 px-3 py-2 text-left font-mono text-[0.6875rem] text-muted-foreground hover:text-foreground"
    >
      <ChevronRight class="size-3 shrink-0 transition-transform group-data-open/watch:rotate-90" />
      <CircleAlert class="size-3.5 shrink-0 text-destructive" />
      <span class="text-foreground">live reload stopped</span>
      <span class="min-w-0 truncate">{summary(props.entry.data.message)}</span>
    </CollapsibleTrigger>
    <CollapsibleContent class="border-t border-border/60 px-3 py-3 text-[0.8125rem] leading-relaxed">
      <Markdown text={props.entry.data.message} />
    </CollapsibleContent>
  </Collapsible>
))
