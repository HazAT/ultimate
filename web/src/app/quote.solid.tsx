import { TextQuote, X } from '@lucide/solid'
import { cn } from 'cn'
import { createSignal, For, Show } from 'solid-js'
import { MentionText } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { projectText } from '../components/ai/mentions.ts'
import type { Quote } from './quotes.ts'

const FOLDED_LINES = 4
const FOLDED_CHARS = 420

const place = ({ source }: Quote) => `#${source.conversation}/${source.entry}`
const size = ({ body }: Quote) => {
  const words = body.split(/\s+/).filter(Boolean).length
  return `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}`
}

export function DraftQuotes(props: {
  quotes: readonly Quote[]
  name: string
  disabled: boolean
  remove: (quote: Quote) => void
}) {
  return (
    <div class="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto px-3 pt-3 empty:hidden">
      <For each={props.quotes}>
        {(quote, index) => (
          <div
            class="flex h-7 max-w-full min-w-0 items-center rounded-md border border-border/80 bg-terminal font-mono text-[0.6875rem] text-muted-foreground pointer-coarse:h-9"
            data-ui="quote-chip"
          >
            <Popover>
              <PopoverTrigger
                aria-label={`Read quote ${index() + 1} in ${props.name}`}
                class="flex h-full min-w-0 items-center gap-1.5 rounded-l-md pl-2 hover:text-foreground data-open:text-foreground"
              >
                <TextQuote aria-hidden="true" class="size-3.5 shrink-0" />
                <span class="truncate text-foreground/90">{quote.source.project}</span>
                <span class="shrink-0">{`${place(quote)} · ${size(quote)}`}</span>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                aria-label={`Quote ${index() + 1} in ${props.name}`}
                class="max-h-[min(var(--available-height),22rem)] w-[min(30rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain p-3 text-[0.8125rem] leading-relaxed break-words whitespace-pre-wrap"
                initialFocus="content"
                side="top"
              >
                <p class="mb-1.5 font-mono text-[0.6875rem] text-muted-foreground">
                  {`${projectText(quote.source)} · ${quote.by}`}
                </p>
                {quote.body}
              </PopoverContent>
            </Popover>
            <Button
              aria-label={`Remove quote ${index() + 1} from ${props.name}`}
              class="h-full w-7 shrink-0 rounded-r-md p-0 hover:text-foreground pointer-coarse:w-9"
              disabled={props.disabled}
              onClick={() => props.remove(quote)}
              size={null}
              variant={null}
            >
              <X class="size-3" />
            </Button>
          </div>
        )}
      </For>
    </div>
  )
}

let sentQuotes = 0

export function SentQuote(props: { quote: Quote }) {
  const number = ++sentQuotes
  const [open, setOpen] = createSignal(false)
  const long = () =>
    props.quote.body.length > FOLDED_CHARS || props.quote.body.split('\n').length > FOLDED_LINES
  return (
    <div
      class="min-w-0 rounded-r-md border-l-2 border-brand/40 bg-background/50 px-3 py-1.5"
      data-ui="quote"
    >
      <div class="flex min-w-0 flex-wrap items-center gap-x-1.5 font-mono text-[0.6875rem] leading-5 text-muted-foreground">
        <span class="flex max-w-full min-w-0">
          <MentionText text={projectText(props.quote.source)} />
        </span>
        · {props.quote.by}
      </div>
      <p
        class={cn(
          'text-[0.8125rem] leading-relaxed break-words whitespace-pre-wrap text-foreground/80',
          long() && !open() && 'line-clamp-4',
        )}
      >
        {long() && !open() ? props.quote.body.replace(/\n\s*\n/g, '\n') : props.quote.body}
      </p>
      <Show when={long()}>
        <Button
          aria-label={`Show ${open() ? 'less' : 'all'} of sent quote ${number}: ${props.quote.source.project} ${place(props.quote)}`}
          class="h-6 p-0 font-mono text-[0.6875rem] font-normal text-muted-foreground hover:text-foreground pointer-coarse:h-9"
          onClick={() => setOpen(!open())}
          size={null}
          variant={null}
        >
          {open() ? 'Show less' : `Show all · ${size(props.quote)}`}
        </Button>
      </Show>
    </div>
  )
}
