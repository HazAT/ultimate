import { CircleAlert } from '@lucide/solid'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { renderEntry } from '@/sdk/solid'
import { WatchFailedEntry } from './entries.shared.ts'

export const WatchFailed = renderEntry(WatchFailedEntry, (props) => (
  <section class="min-w-0 rounded-md border border-border border-l-2 border-l-destructive/60 bg-muted/20">
    <header class="flex items-center gap-2 border-b border-border/60 px-3 py-2 font-mono text-[11px] text-muted-foreground">
      <CircleAlert class="size-3.5 text-destructive" />
      <span>live reload stopped</span>
    </header>
    <div class="px-3 py-3 text-[13px] leading-relaxed">
      <Markdown text={props.entry.data.message} />
    </div>
  </section>
))
