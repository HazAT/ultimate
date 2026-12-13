import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { expect, it } from 'vitest'
import { browserPages } from '../../../../test/e2e/browser-pages-helpers.ts'
import { post, prebuiltServer, temp } from '../../../../test/helpers.ts'
import { target } from '../../links.web.ts'

const newPage = browserPages(chromium)

it('switching projects opens @ultimate, not the saved Inbox or a concluded coordinator', async ({
  onTestFinished,
}) => {
  const userHome = await temp('ultimate-project-switch-')
  const server = await prebuiltServer({ userHome, home: join(userHome, 'state') })
  onTestFinished(() => server.close())
  const { data: standing } = await post(server, '/api/extensions/subagents/actions/standing', {
    args: { name: 'ultimate' },
  })
  const { data: branch } = await post(server, '/api/conversations')
  const saved = await post(server, '/api/ui', {
    ops: [
      { key: 'ext.conversations.concluded', value: [branch.id] },
      { key: 'shell.conversation', value: branch.id },
      { key: 'shell.surface', value: 'board' },
    ],
  })
  expect(saved.status).toBe(200)
  const page = await newPage()
  const project = { current: false, name: 'my-app', url: server.url }
  await page.goto(target(project, new URL('http://localhost:4747'))!)
  await page.waitForURL(/[?&]conversation=\d+/)
  expect(page.url()).toBe(`${server.url}/?conversation=${standing.result}`)
  await page.locator('#app [data-surface="agent"][data-selected]').waitFor()
})
