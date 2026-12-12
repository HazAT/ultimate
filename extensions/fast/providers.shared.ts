export const FAST_PROVIDERS = ['openai-codex', 'openai'] as const

export const fastProvider = (model: string) =>
  FAST_PROVIDERS.some((provider) => model.startsWith(`${provider}/`))
