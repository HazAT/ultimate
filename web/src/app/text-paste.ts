export type Paste = { id: number; text: string }

const maxLines = 10
const maxChars = 1000

const lineCount = (text: string) => text.split('\n').length

export const overLimit = (text: string) => lineCount(text) > maxLines || text.length > maxChars

const unbreakable = (label: string) => `\u200b${label.replaceAll(' ', '\u00a0')}`

const pasteMarker = (paste: Paste) =>
  unbreakable(
    lineCount(paste.text) > maxLines
      ? `[paste #${paste.id} +${lineCount(paste.text)} lines]`
      : `[paste #${paste.id} ${paste.text.length} chars]`,
  )

export function insertPaste(
  text: string,
  start: number,
  end: number,
  block: string,
  pastes: readonly Paste[],
) {
  const paste = { id: Math.max(0, ...pastes.map(({ id }) => id)) + 1, text: block }
  const marker = pasteMarker(paste)
  return {
    text: text.slice(0, start) + marker + text.slice(end),
    pastes: [...pastes, paste],
    caret: start + marker.length,
  }
}

const labels = /\u200b\[paste\u00a0#\d+\u00a0(?:\+\d+\u00a0lines|\d+\u00a0chars)\]/g

export const expandPastes = (text: string, pastes: readonly Paste[]) =>
  pastes.length
    ? text.replace(
        labels,
        (label) => pastes.find((paste) => pasteMarker(paste) === label)?.text ?? label,
      )
    : text

export const pastesIn = (text: string, pastes: readonly Paste[]) =>
  pastes.filter((paste) => text.includes(pasteMarker(paste)))

export function deletePasteAt(
  text: string,
  caret: number,
  direction: 'backward' | 'forward',
  pastes: readonly Paste[],
) {
  for (const paste of pastes) {
    const marker = pasteMarker(paste)
    const start = direction === 'backward' ? caret - marker.length : caret
    if (start < 0 || text.slice(start, start + marker.length) !== marker) continue
    const rest = text.slice(0, start) + text.slice(start + marker.length)
    return { text: rest, pastes: pastesIn(rest, pastes), caret: start }
  }
  return undefined
}

export function markedSegments(text: string, pastes: readonly Paste[]) {
  const segments: { text: string; paste?: Paste }[] = []
  let at = 0
  for (const match of text.matchAll(labels)) {
    const paste = pastes.find((candidate) => pasteMarker(candidate) === match[0])
    if (!paste) continue
    if (match.index > at) segments.push({ text: text.slice(at, match.index) })
    segments.push({ text: match[0], paste })
    at = match.index + match[0].length
  }
  if (at < text.length) segments.push({ text: text.slice(at) })
  return segments
}

export function pasteSize(paste: Paste) {
  const lines = lineCount(paste.text)
  return lines > maxLines
    ? `${lines.toLocaleString()} lines`
    : `${paste.text.length.toLocaleString()} chars`
}
