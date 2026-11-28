import { cell } from '../../lib/cell.web.ts'
import { inProcess } from '../../lib/errors.shared.ts'
import { DEFAULT_FAMILY } from '../../lib/families.shared.ts'
import type { FamiliesView, FamilyView } from './refs.ts'

export const agentsPanel = 'agents'
export const familiesCache = cell<FamiliesView | undefined>(undefined)

type Fetch = () => Promise<FamiliesView>

export type FamiliesLoad =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'stale'; fetch: Fetch }
export type LoadEvent = { type: 'refresh'; fetch: Fetch } | { type: 'loaded' }

export function loadStep(load: FamiliesLoad, event: LoadEvent): [FamiliesLoad, Fetch?] {
  if (event.type === 'refresh')
    return load.state === 'idle'
      ? [{ state: 'loading' }, event.fetch]
      : [{ state: 'stale', fetch: event.fetch }]
  return load.state === 'stale' ? [{ state: 'loading' }, load.fetch] : [{ state: 'idle' }]
}

let revision: string | undefined
let load: FamiliesLoad = { state: 'idle' }
let loaded: PromiseWithResolvers<void> | undefined

function step(event: LoadEvent) {
  const [next, fetch] = loadStep(load, event)
  load = next
  if (fetch)
    inProcess(
      'a fetch for this page only; the next page load fetches again',
      fetch()
        .then(familiesCache.set)
        .catch((error: unknown) => console.error('models: families not loaded', error))
        .finally(() => step({ type: 'loaded' })),
    )
  else if (load.state === 'idle') {
    loaded?.resolve()
    loaded = undefined
  }
}

export function refresh(fetch: Fetch) {
  loaded ??= Promise.withResolvers()
  const { promise } = loaded
  step({ type: 'refresh', fetch })
  return promise
}

export function refreshFor(next: string, fetch: () => Promise<FamiliesView>) {
  if (revision === next) return undefined
  revision = next
  return refresh(fetch)
}

export const runsOn = (family: FamilyView) => family.model ?? family.follows
export const thinkingOf = (family: FamilyView) =>
  family.thinking ?? (family.model ? undefined : family.followsThinking)

export function familyOf(
  families: FamiliesView | undefined,
  ref: { provider: string; modelId: string } | undefined,
  thinking: string | undefined,
  recorded: string | null | undefined,
) {
  if (!ref) return undefined
  const family = families?.families.find((item) => item.name === (recorded ?? DEFAULT_FAMILY))
  if (!family || recorded) return family
  const stillUsesDefault =
    runsOn(family) === `${ref.provider}/${ref.modelId}` &&
    (thinkingOf(family) ?? thinking) === thinking
  return stillUsesDefault ? family : undefined
}

export const modelIdOf = (ref: string) => ref.slice(ref.indexOf('/') + 1)
