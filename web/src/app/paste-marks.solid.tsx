import { ClipboardPaste } from '@lucide/solid'
import { cn } from 'cn'
import { createEffect, For, onSettled } from 'solid-js'
import { markedSegments, pasteSize } from './text-paste.ts'
import type { Paste } from './text-paste.ts'

const hues = [
  'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  'bg-teal-500/15 text-teal-700 dark:text-teal-300',
  'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  'bg-violet-500/15 text-violet-700 dark:text-violet-300',
]

export function PasteMarks(props: {
  text: string
  pastes: readonly Paste[]
  editor: () => HTMLTextAreaElement | undefined
  class: string
}) {
  let marks: HTMLDivElement | undefined
  createEffect(
    () => [props.text, props.editor()] as const,
    ([, editor]) => {
      if (marks) marks.scrollTop = editor?.scrollTop ?? 0
    },
  )
  onSettled(() => {
    const editor = props.editor()
    const follow = () => {
      if (marks) marks.scrollTop = editor?.scrollTop ?? 0
    }
    editor?.addEventListener('scroll', follow)
    return () => editor?.removeEventListener('scroll', follow)
  })
  return (
    <div
      aria-hidden="true"
      class={cn(
        'pointer-events-none [grid-area:1/1] overflow-hidden font-sans leading-relaxed break-words whitespace-pre-wrap',
        props.class,
      )}
      data-ui="prompt-pastes"
      ref={(element) => {
        marks = element
      }}
    >
      <For each={markedSegments(props.text, props.pastes)}>
        {(segment) =>
          segment.paste ? (
            <span class="relative">
              <span class="invisible">{segment.text}</span>
              <span class="absolute inset-x-0 inset-y-px flex justify-center overflow-hidden">
                <span
                  class={cn(
                    'flex items-center gap-1 rounded px-1.5 text-[12.5px] whitespace-nowrap',
                    hues[(segment.paste.id - 1) % hues.length],
                  )}
                >
                  <ClipboardPaste class="size-3 shrink-0" />
                  {`#${segment.paste.id} · ${pasteSize(segment.paste)}`}
                </span>
              </span>
            </span>
          ) : (
            <span>{segment.text}</span>
          )
        }
      </For>
      {'\u200b'}
    </div>
  )
}
