import { cell } from '../../lib/cell.web.ts'
import { DEFAULT_FAMILY } from '../../lib/families.shared.ts'
import type { FamiliesView, FamilyView } from './refs.ts'

export const agentsPanel = 'agents'
export const familiesCache = cell<FamiliesView | undefined>(undefined)

type Fetch = () => Promise<FamiliesView>

let revision: string | undefined
let latest: Fetch | undefined
let loading: Promise<void> | undefined

async function drain() {
  for (let fetch = latest; fetch; fetch = latest) {
    latest = undefined
    try {
      familiesCache.set(await fetch())
    } catch (error) {
      console.error('models: families not loaded', error)
    }
  }
  loading = undefined
}

export function refresh(fetch: Fetch) {
  latest = fetch
  loading ??= drain()
  return loading
}

export function refreshFor(next: string, fetch: Fetch) {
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
  if (!family) return undefined
  const runsFamilyModel = runsOn(family) === `${ref.provider}/${ref.modelId}`
  const familyModelUnknown = !runsOn(family)
  if (recorded) return runsFamilyModel || familyModelUnknown ? family : undefined
  return runsFamilyModel && (thinkingOf(family) ?? thinking) === thinking ? family : undefined
}

export const modelIdOf = (ref: string) => ref.slice(ref.indexOf('/') + 1)
