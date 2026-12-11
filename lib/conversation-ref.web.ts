const hues = [
  {
    tag: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
    border: 'border-sky-500/60',
    card: 'border-sky-500/25 hover:border-sky-500/50 data-[selected=true]:border-sky-500/60',
    text: 'text-sky-600 dark:text-sky-400',
  },
  {
    tag: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
    border: 'border-teal-500/60',
    card: 'border-teal-500/25 hover:border-teal-500/50 data-[selected=true]:border-teal-500/60',
    text: 'text-teal-600 dark:text-teal-400',
  },
  {
    tag: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    border: 'border-emerald-500/60',
    card: 'border-emerald-500/25 hover:border-emerald-500/50 data-[selected=true]:border-emerald-500/60',
    text: 'text-emerald-600 dark:text-emerald-400',
  },
  {
    tag: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    border: 'border-amber-500/60',
    card: 'border-amber-500/25 hover:border-amber-500/50 data-[selected=true]:border-amber-500/60',
    text: 'text-amber-600 dark:text-amber-400',
  },
  {
    tag: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
    border: 'border-orange-500/60',
    card: 'border-orange-500/25 hover:border-orange-500/50 data-[selected=true]:border-orange-500/60',
    text: 'text-orange-600 dark:text-orange-400',
  },
  {
    tag: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    border: 'border-rose-500/60',
    card: 'border-rose-500/25 hover:border-rose-500/50 data-[selected=true]:border-rose-500/60',
    text: 'text-rose-600 dark:text-rose-400',
  },
  {
    tag: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
    border: 'border-violet-500/60',
    card: 'border-violet-500/25 hover:border-violet-500/50 data-[selected=true]:border-violet-500/60',
    text: 'text-violet-600 dark:text-violet-400',
  },
  {
    tag: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
    border: 'border-indigo-500/60',
    card: 'border-indigo-500/25 hover:border-indigo-500/50 data-[selected=true]:border-indigo-500/60',
    text: 'text-indigo-600 dark:text-indigo-400',
  },
]

export const featureTagClass = 'min-w-0 truncate rounded px-1.5 font-sans text-[0.625rem] leading-4'

export function featureAccent(feature: string) {
  let hash = 0
  for (const char of feature) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) | 0
  return hues[(hash >>> 0) % hues.length]
}

export function featureHue(feature: string) {
  return featureAccent(feature).tag
}

export function conversationRefParts({
  standing,
  title,
  feature,
  live,
}: {
  standing?: string
  title?: string
  feature?: string
  live?: string
}) {
  const tag = standing ? undefined : feature
  return { tag, name: standing ?? title ?? (tag ? undefined : live) }
}
