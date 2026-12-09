import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { expect, it } from 'vitest'
import { prebuiltServer, post, temp } from '../../../../test/helpers.ts'
import { browserBinary } from '../../../browser/server.ts'

it('aligns the older-history label with the sidebar and gives it a 44 px phone target', async ({
  onTestFinished,
}) => {
  const userHome = await temp('ultimate-concluded-history-')
  const server = await prebuiltServer({ userHome, home: join(userHome, 'state'), port: 0 })
  onTestFinished(() => server.close())
  const ids: number[] = []
  for (let i = 0; i < 51; i++) {
    const { data } = await post(server, '/api/conversations')
    ids.push(data.id)
  }
  const update = await post(server, '/api/ui', {
    ops: [{ key: 'ext.conversations.concluded', value: ids }],
  })
  expect(update.status).toBe(200)

  const browser = await chromium.launch({
    executablePath: await browserBinary(),
    env: { ...process.env, TMPDIR: undefined },
  })
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true })
  await page.goto(server.url)
  await page.waitForURL(/[?&]conversation=\d+/)
  await page.getByRole('button', { name: 'Toggle sidebar' }).click()
  const heading = page.getByRole('button', { name: 'Concluded conversations' })
  await heading.click()
  const older = page.getByRole('button', { name: 'Show 1 older', exact: true })
  await older.scrollIntoViewIfNeeded()
  expect((await older.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  const textStart = await older.evaluate((button) => {
    const label = document.createRange()
    label.selectNodeContents(button)
    return label.getBoundingClientRect().left
  })
  const headingInset = await heading.evaluate(
    (button) =>
      button.getBoundingClientRect().left + parseFloat(getComputedStyle(button).paddingLeft),
  )
  expect(textStart).toBeCloseTo(headingInset)
})
