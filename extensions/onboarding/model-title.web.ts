export const modelTitle = (
  model: { provider: string; name: string },
  providers: readonly { id: string; name: string }[],
) => {
  const provider = providers.find((candidate) => candidate.id === model.provider)?.name
  const short = provider?.split(/ subscription| \(/)[0] ?? model.provider
  const name = model.name.replace(/^Claude /, '').replace(` (${short})`, '')
  return `${name} · ${short}`
}
