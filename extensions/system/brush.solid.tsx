import { createSignal, onSettled, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { cn, holdEscape } from '@/sdk/solid'

const DRAG_THRESHOLD_PX = 4

type Drag = { pointer: number; x: number; area: DOMRect; moved: boolean }

export function Brush(props: {
  onSelect: (startFraction: number, endFraction: number) => void
  children: JSX.Element
}) {
  let root!: HTMLDivElement
  const [span, setSpan] = createSignal<{ left: number; width: number }>()
  let drag: Drag | undefined
  let releaseEscape: (() => void) | undefined
  let swallowNextClick = false
  const between = (current: Drag, x: number) => {
    const clamp = (value: number) =>
      Math.min(current.area.right, Math.max(current.area.left, value))
    return [clamp(current.x), clamp(x)].toSorted((a, b) => a - b)
  }
  const stop = () => {
    drag = undefined
    setSpan(undefined)
    releaseEscape?.()
    releaseEscape = undefined
  }
  const click = (event: MouseEvent) => {
    if (!swallowNextClick) return
    swallowNextClick = false
    event.stopPropagation()
    event.preventDefault()
  }
  onSettled(() => {
    root.addEventListener('click', click, { capture: true })
    return () => {
      stop()
      root.removeEventListener('click', click, { capture: true })
    }
  })
  return (
    <div
      class={cn('relative', span() && 'select-none')}
      data-brush
      onPointerDown={(event) => {
        swallowNextClick = false
        if (event.pointerType === 'touch' || event.button !== 0) return
        const timeline = event.target instanceof Element && event.target.closest('[data-timeline]')
        if (!timeline) return
        const area = timeline.getBoundingClientRect()
        drag = {
          pointer: event.pointerId,
          x: event.clientX,
          area,
          moved: false,
        }
      }}
      onPointerMove={(event) => {
        if (drag?.pointer !== event.pointerId) return
        if (!drag.moved) {
          if (Math.abs(event.clientX - drag.x) < DRAG_THRESHOLD_PX) return
          drag.moved = true
          root.setPointerCapture(event.pointerId)
          releaseEscape = holdEscape(stop)
        }
        const [from, to] = between(drag, event.clientX)
        const origin = root.getBoundingClientRect().left
        setSpan({ left: from - origin, width: to - from })
      }}
      onPointerUp={(event) => {
        if (drag?.pointer !== event.pointerId) return
        const { area, moved } = drag
        const [from, to] = between(drag, event.clientX)
        stop()
        if (!moved) return
        swallowNextClick = true
        if (to - from >= DRAG_THRESHOLD_PX)
          props.onSelect((from - area.left) / area.width, (to - area.left) / area.width)
      }}
      onPointerCancel={stop}
      ref={root}
    >
      {props.children}
      <Show when={span()}>
        {(shown) => (
          <span
            aria-hidden="true"
            class="pointer-events-none absolute inset-y-0 rounded-sm border-x border-brand/60 bg-brand/10"
            data-brush-selection
            style={{ left: `${shown().left}px`, width: `${shown().width}px` }}
          />
        )}
      </Show>
    </div>
  )
}
