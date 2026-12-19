import { insertIntoComposer, isMac, uncoveredComposer } from '@/sdk/solid'
import { isReferenceClick } from './reference.web.ts'

export function insertReferenceIntoActiveComposer(token: string) {
  const editor = uncoveredComposer()
  if (!(editor instanceof HTMLTextAreaElement)) return false
  const raw = editor.dataset.conversation
  const id = raw && /^\d+$/.test(raw) ? Number(raw) : undefined
  if (id === undefined || !Number.isSafeInteger(id) || id < 1) return false
  insertIntoComposer(id, token)
  editor.focus()
  return true
}

export function referenceOnClick(event: MouseEvent, token: string) {
  if (!isReferenceClick(event, isMac)) return false
  event.preventDefault()
  event.stopPropagation()
  return insertReferenceIntoActiveComposer(token)
}
