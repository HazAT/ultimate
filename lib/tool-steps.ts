const quoted = (value: unknown) => (typeof value === 'string' ? `"${value}"` : '')

export function fileLabel(path: string) {
  const words = (part: string) =>
    part
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim()
  return path.split('/').filter(Boolean).slice(-2).map(words).filter(Boolean).join(' / ')
}

function uiStep(step: Record<string, unknown>) {
  if (step.ui === 'query') return `query ${quoted(step.text)}`.trim()
  const last = Array.isArray(step.steps) ? step.steps.at(-1) : undefined
  if (step.ui === 'act' && last && typeof last === 'object')
    return `${String(last.action ?? 'act')} ${quoted(last.ref)}`.trim()
  return String(step.ui)
}

export function stepOf(name: string, args: Readonly<Record<string, unknown>>) {
  const parts = [
    typeof args.path === 'string' ? fileLabel(args.path) : '',
    typeof args.url === 'string' ? args.url : '',
    typeof args.selector === 'string' ? args.selector : '',
    typeof args.width === 'number' ? `${args.width} px` : '',
    typeof args.theme === 'string' ? args.theme : '',
  ]
  const steps = Array.isArray(args.steps) ? args.steps : []
  const last = steps.at(-1)
  if (last && typeof last === 'object' && !Array.isArray(last)) {
    const [kind, value] = Object.entries(last)[0] ?? []
    if (kind === 'click' || kind === 'press' || kind === 'send')
      parts.push(`${kind} ${quoted(value)}`)
    else if (kind === 'fill' && Array.isArray(value)) parts.push(`fill ${quoted(value[0])}`)
    else if (kind === 'until') parts.push('after the turn')
    else if (kind === 'ui') parts.push(uiStep(last as Record<string, unknown>))
    else if (kind) parts.push(kind)
  }
  return parts.filter(Boolean).join(' · ') || name
}
