import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'

// Shiki gives an empty line one empty token, not none; its wasm does not load here, so stand in for it.
vi.mock('../../web/src/components/markdown/highlight.ts', async (original) => ({
  ...(await original<typeof import('../../web/src/components/markdown/highlight.ts')>()),
  highlight: (code: string) => code.split('\n').map((content) => [{ content, offset: 0 }]),
}))

import { HighlightedCode } from '../../web/src/components/markdown/markdown.solid.tsx'
import { renderSolid } from './solid-dom-setup.ts'

it('keeps an empty line in highlighted code as its own line, and spaces as spaces', () => {
  const view = renderSolid(() => <HighlightedCode code={'first\n\n  \nlast'} language="text" />)
  flush()
  const lines = [...view.querySelectorAll('code > span.block')]
  expect(lines.map((line) => line.textContent)).toEqual(['first', '\n', '  ', 'last'])
})
