import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from 'tailwindcss'
import { expect, it } from 'vitest'

const entry = fileURLToPath(new URL('../web/src/index.css', import.meta.url))
const resolve = createRequire(entry).resolve

async function builtCss() {
  const compiler = await compile(await readFile(entry, 'utf8'), {
    base: dirname(entry),
    loadStylesheet: async (id, base) => {
      const path = resolve(id === 'tailwindcss' ? 'tailwindcss/index.css' : id, { paths: [base] })
      return { path, base: dirname(path), content: await readFile(path, 'utf8') }
    },
  })
  return compiler.build(['font-sans', 'font-mono'])
}

it('reads every font family from --font-sans and --font-mono, so setting them on :root changes every font', async () => {
  const css = (await builtCss()).replace(/@font-face\s*\{[^}]*\}/g, '')
  const families = [...css.matchAll(/(?:font-family|--default(?:-mono)?-font-family):\s*([^;]+);/g)]
  const hardCoded = families.filter(([, value]) => !value.startsWith('var(--'))
  expect(families.length).toBeGreaterThan(0)
  expect(hardCoded.map(([rule]) => rule)).toEqual([])
})
