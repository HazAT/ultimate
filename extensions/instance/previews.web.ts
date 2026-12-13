import { runCommand, writingAs } from '@/sdk/solid'
import type { Preview } from './refs.ts'

export const isLoopback = (hostname: string) =>
  /^(127\.0\.0\.1|localhost|\[::1\])$|\.localhost$/.test(hostname)

export function previewFrameUrl(preview: Preview) {
  if (isLoopback(location.hostname)) return preview.url
  const tailnet = preview.tailnet && URL.parse(preview.tailnet)
  if (
    location.protocol === 'https:' &&
    tailnet &&
    tailnet.protocol === 'https:' &&
    tailnet.hostname === location.hostname
  )
    return preview.tailnet
  return undefined
}

let previews: Preview[] | undefined
let shown: { preview: Preview; url: string } | undefined
let frame: HTMLIFrameElement | undefined
let refetch = () => {}
const listeners = new Set<() => void>()
const changed = () => {
  for (const listener of listeners) listener()
}

export const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const getPreviews = () => previews
export const getShown = () => shown
export const refetchPreviews = () => refetch()
export const getFrame = () => (frame?.isConnected ? frame : undefined)

export function framed(element: HTMLIFrameElement) {
  frame = element
  changed()
}

export function show(preview: Preview | undefined, url = preview && previewFrameUrl(preview)) {
  shown = preview && url ? { preview, url } : undefined
  changed()
}

export function returnToProject() {
  if (!shown) return
  show(undefined)
  runCommand('subagents.ultimate')
}

export function polled(data: Preview[], again: () => void) {
  refetch = again
  previews = data
  if (
    shown &&
    !data.some(
      (preview) => preview.running && preview.id === shown?.preview.id && previewFrameUrl(preview),
    )
  )
    return writingAs('app', returnToProject)
  changed()
}
