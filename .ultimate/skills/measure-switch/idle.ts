// What an open page costs while nobody touches it: renderer and GPU process CPU, main-thread time and frames.
// Usage: node idle.ts <scenarios.json> [--seconds 15] [--headed]
// scenarios.json: [{ "name", "url", "surface"?, "reducedMotion"?, "css"?, "js"? }]; `js` is an expression run after
// load (a Promise is awaited), `css` a style tag added after load. Headed opens a window off screen, so frames run at
// the display's rate (120 Hz on ProMotion), as for a person; headless renders far fewer frames. `fps` counts
// animation frames in the second before the measured window (counting during it would itself request frames).
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { browserBinary } from '../../../extensions/browser/server.ts'

interface Scenario {
  name: string
  url: string
  surface?: string
  reducedMotion?: boolean
  css?: string
  js?: string
}
const args = process.argv.slice(2)
const flag = (name: string) => {
  const index = args.indexOf(name)
  return index < 0 ? undefined : args[index + 1]
}
if (!args[0]) throw new Error('Usage: node idle.ts <scenarios.json> [--seconds 15] [--headed]')
const scenarios = JSON.parse(readFileSync(args[0], 'utf8')) as Scenario[]
const seconds = Number(flag('--seconds') ?? 15)
const headed = args.includes('--headed')

const browser = await chromium.launch({
  executablePath: process.env.ULTIMATE_CHROMIUM ?? (await browserBinary()),
  headless: !headed,
  args: headed ? ['--window-position=-2900,-2900', '--window-size=1512,945'] : [],
})
const browserCdp = await browser.newBrowserCDPSession()
const cpu = async () => {
  const { processInfo } = (await browserCdp.send('SystemInfo.getProcessInfo' as never)) as {
    processInfo: { type: string; cpuTime: number }[]
  }
  const byType: Record<string, number> = {}
  for (const process of processInfo)
    byType[process.type] = (byType[process.type] ?? 0) + process.cpuTime
  return byType
}

for (const scenario of scenarios) {
  const page = await browser.newPage({ viewport: { width: 1512, height: 945 } })
  await page.addInitScript(() => sessionStorage.setItem('ultimate.driven', '1'))
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: scenario.reducedMotion ? 'reduce' : '' }],
  })
  await page.goto(scenario.url)
  await page.locator('[data-surface]').first().waitFor()
  if (scenario.surface) await page.locator(`[data-surface="${scenario.surface}"]`).first().click()
  if (scenario.css) await page.addStyleTag({ content: scenario.css })
  if (scenario.js) await page.evaluate(scenario.js)
  await page.waitForTimeout(3000)
  const readMetrics = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics')
    return Object.fromEntries(metrics.map((metric) => [metric.name, metric.value]))
  }
  const frames = await page.evaluate(
    (ms) =>
      new Promise<number>((done) => {
        let count = 0
        const end = performance.now() + ms
        const tick = () =>
          performance.now() < end ? (count++, requestAnimationFrame(tick)) : done(count)
        requestAnimationFrame(tick)
      }),
    1000,
  )
  const [m0, c0] = [await readMetrics(), await cpu()]
  const animations = await page.evaluate(() => {
    const names: Record<string, number> = {}
    for (const animation of document.getAnimations()) {
      const name = (animation as CSSAnimation).animationName ?? 'other'
      names[name] = (names[name] ?? 0) + 1
    }
    return { ...names, ...(document.documentElement.hasAttribute('data-still') && { still: true }) }
  })
  await page.waitForTimeout(seconds * 1000)
  const [m1, c1] = [await readMetrics(), await cpu()]
  const share = (before = 0, after = 0) => `${(((after - before) / seconds) * 100).toFixed(1)}%`
  console.log(
    [
      scenario.name.padEnd(28),
      `renderer ${share(c0.renderer, c1.renderer).padStart(6)}`,
      `gpu ${share(c0.GPU, c1.GPU).padStart(6)}`,
      `main ${share(m0.ThreadTime, m1.ThreadTime).padStart(6)}`,
      `style ${share(m0.RecalcStyleDuration, m1.RecalcStyleDuration).padStart(6)}`,
      `script ${share(m0.ScriptDuration, m1.ScriptDuration).padStart(6)}`,
      `fps ${frames}`,
      JSON.stringify(animations),
    ].join('  '),
  )
  await page.close()
}
await browser.close()
