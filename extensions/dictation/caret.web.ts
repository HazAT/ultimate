const copied = [
  'boxSizing',
  'width',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'letterSpacing',
  'lineHeight',
  'textTransform',
  'wordSpacing',
  'tabSize',
] as const

export function caretPoint(field: HTMLTextAreaElement, offset: number) {
  const style = getComputedStyle(field)
  const mirror = document.createElement('div')
  for (const property of copied) mirror.style[property] = style[property]
  Object.assign(mirror.style, {
    position: 'fixed',
    visibility: 'hidden',
    top: '0',
    left: '0',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
  })
  mirror.textContent = field.value.slice(0, offset)
  const marker = mirror.appendChild(document.createElement('span'))
  marker.textContent = '\u200b'
  document.body.append(mirror)
  const { left, top, height } = marker.getBoundingClientRect()
  mirror.remove()
  const box = field.getBoundingClientRect()
  const x = box.left + left - field.scrollLeft
  const y = box.top + top - field.scrollTop
  return y < box.top || y + height > box.bottom ? undefined : { x, y, height }
}
