import { createMemo, For } from 'solid-js'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import { ranges } from './match.web.ts'

export function Highlight(props: { text: string; query: string }) {
  const parts = createMemo(() => {
    const out: { text: string; mark: boolean }[] = []
    let at = 0
    for (const [start, end] of ranges(props.text, props.query)) {
      if (start > at) out.push({ text: props.text.slice(at, start), mark: false })
      out.push({ text: props.text.slice(start, end), mark: true })
      at = end
    }
    if (at < props.text.length) out.push({ text: props.text.slice(at), mark: false })
    return out
  })
  return (
    <For each={parts()}>
      {(part) => (part.mark ? <span class="text-brand">{part.text}</span> : part.text)}
    </For>
  )
}

export function Hints(props: { keys: [string, string][] }) {
  return (
    <span class="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground/70 pointer-coarse:hidden">
      <For each={props.keys}>
        {(pair) => (
          <span class="inline-flex items-center gap-1">
            <Kbd>{pair[0]}</Kbd>
            {pair[1]}
          </span>
        )}
      </For>
    </span>
  )
}
