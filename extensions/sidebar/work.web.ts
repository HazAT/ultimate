export type Work = { commits?: number; edits?: number }

export function workOf(
  branch: string | undefined,
  progress: { unlanded: number; uncommitted: number } | undefined,
): Work | undefined {
  if (!progress || !branch) return undefined
  const work: Work = {
    ...(progress.unlanded > 0 && { commits: progress.unlanded }),
    ...(progress.uncommitted > 0 && { edits: progress.uncommitted }),
  }
  return work.commits || work.edits ? work : undefined
}
