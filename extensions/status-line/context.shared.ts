import type { UsageState } from '@earendil-works/pi-durable'

export function usageTotals(usage: Readonly<UsageState>) {
  return [...Object.values(usage.models), ...Object.values(usage.tools)].reduce(
    (sum, bucket) => ({
      input: sum.input + (bucket?.input ?? 0),
      output: sum.output + (bucket?.output ?? 0),
      cacheRead: sum.cacheRead + (bucket?.cacheRead ?? 0),
      cacheWrite: sum.cacheWrite + (bucket?.cacheWrite ?? 0),
      cost: sum.cost + (bucket?.cost?.total ?? 0),
    }),
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
  )
}
