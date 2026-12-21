import { expect, it } from 'vitest'
import { modelTitle } from '../model-title.web.ts'

it('names the model and its provider the way a person reads them', () => {
  // Fresh first run, 2026-12-16: Get ready showed the raw id claude-opus-5-5.
  const providers = [
    { id: 'claude-code', name: 'Claude Code subscription (managed by Claude Code)' },
    { id: 'openai-codex', name: 'OpenAI (ChatGPT Plus/Pro)' },
  ]
  expect(modelTitle({ provider: 'claude-code', name: 'Claude Opus 5.5' }, providers)).toBe(
    'Opus 5.5 · Claude Code',
  )
  // Claude Code's own discovery names a model Pi's catalog lacks, 2026-12-21: 'Opus 5.6 (Claude Code) · Claude Code'.
  expect(modelTitle({ provider: 'claude-code', name: 'Opus 5.6 (Claude Code)' }, providers)).toBe(
    'Opus 5.6 · Claude Code',
  )
  expect(modelTitle({ provider: 'openai-codex', name: 'GPT-6 Astra' }, providers)).toBe(
    'GPT-6 Astra · OpenAI',
  )
})
