import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Minus,
  Plus,
  X,
} from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { cn } from 'cn'
import { createMemo, createSignal, flush, onCleanup, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog.solid.tsx'
import { Slider } from '@/components/ui/slider.solid.tsx'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import { ExternalLinkDialog } from './external-link-dialog.solid.tsx'
import { deadline } from '../../../lib/timers.shared.ts'
import { errorMessage, formatBytes, notify } from '../sdk/hooks.ts'
import {
  blobOf,
  dataBlob,
  dataBytes,
  fileName,
  isRaster,
  markZoomable,
  pngFrom,
  pngOf,
  shownFrom,
  typeOf,
} from './image-viewer.ts'
import type { Shown, ViewerImage } from './image-viewer.ts'

type Size = { width: number; height: number }
type Press = { x: number; y: number; left: number; top: number; id: number; kind: string }
type Point = { x: number; y: number }

const MIN_SCALE = 0.1
const MAX_SCALE = 8
const STEP = 1.25
const PAD_PX = 16
const BAR_PX = 64
const SWIPE_PX = 60

const clamp = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))

const canCopy = () =>
  window.isSecureContext &&
  'ClipboardItem' in window &&
  typeof navigator.clipboard?.write === 'function'

const failed = (what: string) => (error: unknown) =>
  notify({ level: 'error', message: `Could not ${what} the image: ${errorMessage(error)}` })

export function ZoomImage(props: {
  image: ViewerImage
  label: string
  class?: string
  children: JSX.Element
}) {
  const [shown, setShown] = createSignal<Shown>()
  const [open, setOpen] = createSignal(false)
  const [confirming, setConfirming] = createSignal<string>()
  let trigger: HTMLElement | undefined
  return (
    <Dialog
      onOpenChange={(next) => {
        if (next && trigger) setShown(shownFrom(trigger))
        setConfirming(undefined)
        setOpen(next)
      }}
      open={open()}
    >
      <DialogTrigger
        aria-label={props.label}
        class={cn('cursor-zoom-in', props.class)}
        data-zoom-image=""
        ref={(element: HTMLElement) => {
          trigger = element
          markZoomable(element, () => props.image)
        }}
      >
        {props.children}
      </DialogTrigger>
      <DialogContent
        class="inset-0 top-0 left-0 flex h-auto w-auto max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 bg-terminal/95 p-0 shadow-none sm:max-w-none"
        showCloseButton={false}
      >
        <Show when={shown()}>
          {(current) => (
            <ImageViewer
              confirming={confirming()}
              onClose={() => {
                setConfirming(undefined)
                setOpen(false)
              }}
              onConfirm={setConfirming}
              onStep={(next) => {
                setConfirming(undefined)
                setShown(next)
              }}
              shown={current()}
            />
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function ImageViewer(props: {
  shown: Shown
  confirming: string | undefined
  onConfirm: (href: string | undefined) => void
  onStep: (shown: Shown) => void
  onClose: () => void
}) {
  const [zoom, setZoom] = createSignal<'fit' | number>('fit')
  const [loaded, setLoaded] = createSignal<Size & { src: string }>()
  const [broken, setBroken] = createSignal<string>()
  const [stage, setStage] = createSignal<Size>()
  const [copied, setCopied] = createSignal(false)
  let scroller: HTMLDivElement | undefined
  let picture: HTMLImageElement | undefined
  let press: Press | undefined
  let resized: ResizeObserver | undefined
  let uncopy: (() => void) | undefined
  const listening = new AbortController()
  onCleanup(() => {
    listening.abort()
    resized?.disconnect()
    uncopy?.()
  })

  const current = () => props.shown.images[props.shown.index]
  const count = () => props.shown.images.length
  const size = createMemo(() => {
    const image = loaded()
    return image && image.src === current()?.src ? image : undefined
  })
  const unloadable = () => broken() !== undefined && broken() === current()?.src
  const fitScale = createMemo(() => {
    const image = size()
    const room = stage()
    if (!image || !room) return 1
    const width = room.width - 2 * PAD_PX
    const height = room.height - PAD_PX - BAR_PX
    if (width <= 0 || height <= 0) return 1
    return Math.min(1, width / image.width, height / image.height)
  })
  const scale = () => {
    const level = zoom()
    return level === 'fit' ? fitScale() : level
  }
  const pans = () => {
    const image = size()
    const room = stage()
    if (!image || !room) return false
    return (
      image.width * scale() + 2 * PAD_PX > room.width + 1 ||
      image.height * scale() + PAD_PX + BAR_PX > room.height + 1
    )
  }

  const step = (by: number) => {
    const index = props.shown.index + by
    if (index < 0 || index >= count()) return
    setZoom('fit')
    props.onStep({ ...props.shown, index })
  }

  const zoomTo = (next: 'fit' | number, at?: Point) => {
    if (!scroller || !picture || !size()) {
      setZoom(next)
      return
    }
    const box = picture.getBoundingClientRect()
    const view = scroller.getBoundingClientRect()
    const anchor = at ?? { x: view.left + view.width / 2, y: view.top + view.height / 2 }
    const fx = (anchor.x - box.left) / box.width
    const fy = (anchor.y - box.top) / box.height
    setZoom(next === 'fit' ? next : clamp(next))
    flush()
    const after = picture.getBoundingClientRect()
    scroller.scrollLeft += after.left + fx * after.width - anchor.x
    scroller.scrollTop += after.top + fy * after.height - anchor.y
  }
  const zoomBy = (factor: number, at?: Point) => {
    const from = scale()
    const to = clamp(from * factor)
    zoomTo((from < 1 && to > 1) || (from > 1 && to < 1) ? 1 : to, at)
  }

  const keys: Record<string, () => void> = {
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    '+': () => zoomBy(STEP),
    '=': () => zoomBy(STEP),
    '-': () => zoomBy(1 / STEP),
    '0': () => zoomTo('fit'),
    '1': () => zoomTo(1),
  }
  onSettled(() =>
    window.addEventListener(
      'keydown',
      (event) => {
        const key = keys[event.key]
        if (
          !key ||
          props.confirming !== undefined ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey
        )
          return
        if (
          event.key.startsWith('Arrow') &&
          event.target instanceof Element &&
          event.target.closest('[role="slider"]')
        )
          return
        event.preventDefault()
        key()
      },
      { signal: listening.signal },
    ),
  )

  const mountStage = (element: HTMLDivElement) => {
    scroller = element
    resized = new ResizeObserver(() =>
      setStage({ width: element.clientWidth, height: element.clientHeight }),
    )
    resized.observe(element)
    element.addEventListener(
      'wheel',
      (event) => {
        if (!event.ctrlKey && !event.metaKey) return
        event.preventDefault()
        const delta =
          event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 33 : event.deltaY
        zoomBy(Math.exp(-delta * 0.002), { x: event.clientX, y: event.clientY })
      },
      { passive: false, signal: listening.signal },
    )
  }

  const shownPng = () => (size() && picture ? pngOf(picture) : undefined)

  const openInTab = () => {
    const src = current()?.src
    if (!src) return
    const url = new URL(src, location.href)
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      if (url.origin === location.origin) window.open(url.href, '_blank', 'noopener,noreferrer')
      else props.onConfirm(url.href)
      return
    }
    try {
      const blob = dataBlob(src)
      const safe = blob && isRaster(blob) ? blob : shownPng()
      if (!safe) return
      const page = URL.createObjectURL(safe)
      window.open(page, '_blank', 'noopener,noreferrer')
      deadline(60_000, () => URL.revokeObjectURL(page))
    } catch (error) {
      failed('open')(error)
    }
  }

  const download = async () => {
    const image = current()
    if (!image) return
    const blob = await blobOf(image.src).catch(failed('download'))
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = fileName(image, blob.type)
    link.click()
    deadline(10_000, () => URL.revokeObjectURL(url))
  }

  const copy = async () => {
    const src = current()?.src
    if (!src) return
    try {
      const drawn = () => (current()?.src === src ? shownPng() : undefined)
      const png = blobOf(src).then((blob) => pngFrom(blob, drawn))
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      setCopied(true)
      uncopy?.()
      uncopy = deadline(1200, () => setCopied(false))
    } catch (error) {
      failed('copy')(error)
    }
  }

  const caption = () => {
    const image = current()
    if (!image) return ''
    const shape = size()
    const bytes = dataBytes(image.src)
    return [
      image.name,
      shape && `${shape.width}×${shape.height}`,
      bytes === undefined ? undefined : formatBytes(bytes),
      typeOf(image.src),
    ]
      .filter(Boolean)
      .join(' · ')
  }

  const pointerDown = (event: PointerEvent) => {
    if (!scroller || (event.pointerType === 'mouse' && (!pans() || event.button !== 0))) return
    press = {
      x: event.clientX,
      y: event.clientY,
      left: scroller.scrollLeft,
      top: scroller.scrollTop,
      id: event.pointerId,
      kind: event.pointerType,
    }
    if (event.pointerType !== 'mouse') return
    event.preventDefault()
    scroller.setPointerCapture(event.pointerId)
  }
  const pointerMove = (event: PointerEvent) => {
    if (!scroller || press?.id !== event.pointerId || press.kind !== 'mouse') return
    scroller.scrollLeft = press.left - (event.clientX - press.x)
    scroller.scrollTop = press.top - (event.clientY - press.y)
  }
  const pointerUp = (event: PointerEvent) => {
    const start = press
    press = undefined
    if (start?.id !== event.pointerId || start.kind === 'mouse' || pans()) return
    const dx = event.clientX - start.x
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(event.clientY - start.y) < Math.abs(dx) / 2)
      step(dx < 0 ? 1 : -1)
  }

  return (
    <>
      <DialogTitle class="sr-only">{caption() || 'Image'}</DialogTitle>
      <ExternalLinkDialog href={props.confirming} onClose={() => props.onConfirm(undefined)} />
      <div class="flex h-11 shrink-0 items-center gap-1 border-b border-border/60 pr-1.5 pl-3 font-mono text-[0.75rem] text-muted-foreground">
        <Show when={count() > 1}>
          <span class="shrink-0 text-foreground/90">
            {props.shown.index + 1} / {count()}
          </span>
          <span aria-hidden="true">·</span>
        </Show>
        <span class="min-w-0 flex-1 truncate" title={caption()}>
          {caption()}
        </span>
        <Button
          aria-label="Open image in new tab"
          onClick={openInTab}
          size="icon-sm"
          title="Open in new tab"
          variant="ghost"
        >
          <ExternalLink />
        </Button>
        <Button
          aria-label="Download image"
          onClick={download}
          size="icon-sm"
          title="Download"
          variant="ghost"
        >
          <Download />
        </Button>
        <Show when={canCopy()}>
          <Button
            aria-label="Copy image"
            onClick={copy}
            size="icon-sm"
            title="Copy"
            variant="ghost"
          >
            <Show when={copied()} fallback={<Copy />}>
              <Check class="text-success" />
            </Show>
          </Button>
        </Show>
        <Button
          aria-label="Close image viewer"
          onClick={() => props.onClose()}
          size="icon-sm"
          title="Close (Esc)"
          variant="ghost"
        >
          <X />
        </Button>
      </div>
      <div class="relative min-h-0 flex-1">
        <div
          class={cn(
            'absolute inset-0 overflow-auto',
            pans() ? 'cursor-grab active:cursor-grabbing' : 'touch-pan-y',
          )}
          onPointerCancel={() => (press = undefined)}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          ref={mountStage}
        >
          <div class="flex min-h-full w-max min-w-full items-center justify-center p-4 pb-16">
            <Show when={unloadable()}>
              <p class="font-mono text-[0.75rem] text-muted-foreground">
                Could not load this image.
              </p>
            </Show>
            <img
              alt={current()?.name ?? ''}
              class={cn('max-w-none select-none', unloadable() && 'hidden')}
              draggable="false"
              onError={() => setBroken(current()?.src)}
              onLoad={(event) => {
                const element = event.currentTarget
                setLoaded({
                  src: element.getAttribute('src') ?? '',
                  width: element.naturalWidth,
                  height: element.naturalHeight,
                })
              }}
              ref={(element) => (picture = element)}
              src={current()?.src}
              style={size() ? { width: `${size()!.width * scale()}px` } : { visibility: 'hidden' }}
            />
          </div>
        </div>
        <Show when={count() > 1}>
          <Button
            aria-label="Previous image"
            class="absolute top-1/2 left-2 size-10 -translate-y-1/2 rounded-full bg-background/70 backdrop-blur-sm"
            disabled={props.shown.index === 0}
            onClick={() => step(-1)}
            size={null}
            title="Previous (←)"
            variant="ghost"
          >
            <ChevronLeft class="size-5" />
          </Button>
          <Button
            aria-label="Next image"
            class="absolute top-1/2 right-2 size-10 -translate-y-1/2 rounded-full bg-background/70 backdrop-blur-sm"
            disabled={props.shown.index >= count() - 1}
            onClick={() => step(1)}
            size={null}
            title="Next (→)"
            variant="ghost"
          >
            <ChevronRight class="size-5" />
          </Button>
        </Show>
        <div class="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border/60 bg-background/85 px-1.5 py-1 font-mono text-[0.75rem] text-muted-foreground shadow-lg backdrop-blur-sm">
          <Toggle
            aria-label="Fit to window"
            bind={[() => zoom() === 'fit', () => zoomTo('fit')]}
            class="h-7 rounded-full px-2.5 text-[0.75rem] font-normal"
            size={null}
            title="Fit to window (0)"
          >
            Fit
          </Toggle>
          <Toggle
            aria-label="Actual size"
            bind={[() => zoom() === 1, () => zoomTo(1)]}
            class="h-7 rounded-full px-2.5 text-[0.75rem] font-normal"
            size={null}
            title="Actual size (1)"
          >
            100%
          </Toggle>
          <span aria-hidden="true" class="mx-1 h-4 w-px bg-border/70" />
          <Button
            aria-label="Zoom out"
            class="size-7 rounded-full"
            disabled={scale() <= MIN_SCALE}
            onClick={() => zoomBy(1 / STEP)}
            size={null}
            title="Zoom out (−, or Ctrl/⌘ + scroll)"
            variant="ghost"
          >
            <Minus class="size-3.5" />
          </Button>
          <Slider
            aria-label="Zoom level"
            bind={[() => Math.log2(scale()), (level) => zoomTo(2 ** level)]}
            class="hidden w-28 sm:block"
            max={Math.log2(MAX_SCALE)}
            min={Math.log2(MIN_SCALE)}
            step={0.01}
          />
          <Button
            aria-label="Zoom in"
            class="size-7 rounded-full"
            disabled={scale() >= MAX_SCALE}
            onClick={() => zoomBy(STEP)}
            size={null}
            title="Zoom in (+, or Ctrl/⌘ + scroll)"
            variant="ghost"
          >
            <Plus class="size-3.5" />
          </Button>
          <span class="w-11 shrink-0 pr-1 text-right text-foreground/90">
            {Math.round(scale() * 100)}%
          </span>
        </div>
      </div>
    </>
  )
}
