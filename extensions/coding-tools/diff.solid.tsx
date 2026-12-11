import { MessageSquarePlus, SquareArrowOutUpRight } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createMemo, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn } from '@/sdk/solid'
import type { DiffRow } from './diff.web.ts'
import { Caret, useFollow } from './display.solid.tsx'

const tone = {
  add: 'bg-diff-add/10',
  del: 'bg-diff-del/10',
  context: '',
  hunk: 'bg-muted/40 text-muted-foreground',
  gap: 'text-muted-foreground/60',
} as const
const sign = { add: '+', del: '−', context: ' ', hunk: '', gap: '' } as const
const ink = { add: 'text-diff-add', del: 'text-diff-del', context: '', hunk: '', gap: '' } as const

const hunkLine = (text: string) => Number(/\+(\d+)/.exec(text)?.[1] ?? 1)

export function Diff(props: {
  rows: readonly DiffRow[]
  class?: string
  caret?: boolean
  comment?: { label: (row: DiffRow) => string; onComment: (row: DiffRow) => void }
  under?: (row: DiffRow) => JSX.Element
  link?: (line: number) => string | undefined
}) {
  const numbered = createMemo(() =>
    props.rows.some((row) => row.old !== undefined || row.new !== undefined),
  )
  const scroller = useFollow(
    () => !!props.caret,
    () => props.rows,
  )
  return (
    <div
      class={cn(
        '@container overflow-auto bg-terminal py-1 font-mono text-[0.75rem] leading-[1.6]',
        props.class,
      )}
      ref={scroller}
    >
      <Show when={props.caret && props.rows.length === 0}>
        <div class="px-3">
          <Caret />
        </div>
      </Show>
      <div class="grid min-w-max grid-cols-[auto_auto_auto_1fr]">
        <For each={props.rows} keyed={false}>
          {(row, index) => {
            const caret = () => props.caret && index === props.rows.length - 1
            return (
              <Show
                when={row().type !== 'hunk' && row().type !== 'gap'}
                fallback={
                  <div class={cn('col-span-4 flex items-center gap-2 px-3', tone[row().type])}>
                    <Show when={row().type === 'hunk' && props.link?.(hunkLine(row().text))}>
                      {(href) => (
                        <a
                          aria-label={`Open line ${hunkLine(row().text)} in the editor`}
                          class="hover:text-foreground"
                          href={href()}
                          title="Open in the editor"
                        >
                          <SquareArrowOutUpRight class="size-3" />
                        </a>
                      )}
                    </Show>
                    {row().type === 'gap' ? '⋯' : row().text}
                  </div>
                }
              >
                <div class={cn('group/line col-span-4 grid grid-cols-subgrid', tone[row().type])}>
                  <span class="pl-3 text-right text-muted-foreground/50 select-none">
                    {numbered() ? (row().old ?? '') : ''}
                  </span>
                  <span class="pl-2 text-right text-muted-foreground/50 select-none">
                    {numbered() ? (row().new ?? '') : ''}
                  </span>
                  <span class={cn('relative w-6 text-center select-none', ink[row().type])}>
                    <span
                      class={cn(
                        numbered() && props.comment && 'pointer-fine:group-hover/line:invisible',
                      )}
                    >
                      {sign[row().type]}
                    </span>
                    <Show when={numbered() && props.comment}>
                      {(comment) => (
                        <Button
                          aria-label={comment().label(row())}
                          class="absolute inset-0 flex items-center justify-center rounded-sm text-brand opacity-0 group-hover/line:opacity-100 hover:bg-brand hover:text-brand-foreground focus-visible:opacity-100 focus-visible:ring-inset pointer-coarse:bg-transparent pointer-coarse:text-transparent"
                          onClick={() => comment().onComment(row())}
                          size={null}
                          title="Comment on this line"
                          variant={null}
                        >
                          <MessageSquarePlus class="size-3" />
                        </Button>
                      )}
                    </Show>
                  </span>
                  <span class={cn('pr-4 whitespace-pre', ink[row().type])}>
                    {row().text || (caret() ? '' : ' ')}
                    <Show when={caret()}>
                      <Caret />
                    </Show>
                  </span>
                  <Show when={props.under?.(row())}>
                    {(under) => (
                      <div class="sticky left-0 col-span-4 w-[100cqw] bg-background">{under()}</div>
                    )}
                  </Show>
                </div>
              </Show>
            )
          }}
        </For>
      </div>
    </div>
  )
}
