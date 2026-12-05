// Answers a three-question card in a real browser with only the keyboard: letter keys choose, ↑/↓ move between
// questions, Enter sends; the reply reaches @ultimate in the message's own numbering, with the note field's text after it.
// The card opens with the picks chosen; Send turns into Undo over the undo window, holding Send for a second sends at
// once, and leaving the page inside the undo window still sends the answer.
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import type { JsonValue } from '@earendil-works/chord/json'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { chromium } from 'playwright-core'
import { afterEach, expect, it } from 'vitest'
import { browserBinary } from '../../../browser/server.ts'
import { Messages } from '../../../messages/api.ts'
import { context } from '../../../../server/harness.ts'
import { prebuiltServer, post, removeTemp, temp, until } from '../../../../test/helpers.ts'

const questions: JsonValue[] = [
  {
    text: 'Branch starts in the context',
    kind: 'choice',
    ref: '1',
    options: [
      {
        label: 'one-line intent plus breadcrumb',
        key: 'a',
        recommended: true,
        preview: '[Docs](https://example.com) and [Section](#section)',
      },
      { label: 'drop them, rely on abstracts', key: 'b' },
      { label: 'leave as is', key: 'c' },
    ],
  },
  {
    text: "Boxer's copied agents/ultimate.md",
    kind: 'choice',
    ref: '2',
    options: [
      { label: 'assess a way to add tools without forking it', key: 'a', recommended: true },
      { label: 'leave it', key: 'b' },
    ],
  },
  {
    text: 'Land it',
    kind: 'choice',
    ref: '3',
    options: [
      { label: 'yes', key: 'a', recommended: true },
      { label: 'no, change something first', key: 'b' },
    ],
  },
]

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) await close()
})

async function openCard() {
  const home = await temp('ultimate-questions-keys-')
  cleanup.push(() => removeTemp(home))
  const server = await prebuiltServer({
    userHome: home,
    home: join(home, 'state'),
    port: 0,
  })
  cleanup.push(() => server.close())
  // @ultimate asks the user the three decisions on each input, and acknowledges anything else.
  const route: FauxResponseFactory = (transcript) => {
    server.host.faux!.appendResponses([route])
    const last = transcript.messages.at(-1)!
    return last.role === 'user' && last.content === 'ask'
      ? fauxAssistantMessage([fauxToolCall('ask', { text: 'The preview is ready.', questions })], {
          stopReason: 'toolUse',
        })
      : fauxAssistantMessage('Noted.')
  }
  server.host.faux!.setResponses([route])
  const { data } = await post(server, '/api/extensions/subagents/actions/standing', {
    args: { name: 'ultimate' },
  })
  const ultimate = data.result as ConversationId
  const conversation = (await server.harness.conversation(ultimate, context))!
  await (await conversation.submit({ type: 'input', content: 'ask' }, context)).wait(context)
  const log = () => server.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context)
  const ask = async () => (await log())?.messages.findLast((m) => m.to === 'user' && m.reply)
  await until(async () => !!(await ask()))
  const asked = (await ask())!

  const browser = await chromium.launch({
    executablePath: await browserBinary(),
    headless: true,
    // Keep the profile in the test's TMPDIR, but let Chromium put its singleton socket in the short system temp path.
    env: { ...process.env, TMPDIR: undefined },
  })
  cleanup.push(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  })
  await page.goto(`${server.url}/?conversation=${ultimate}`)
  const card = page.locator(`[data-questions-card="message:${asked.id}"]`)
  await card.locator('fieldset').nth(2).waitFor()
  return { conversation, log, ask, asked, page, card }
}

it('answers a decisions card with letters, arrows and Enter', async () => {
  const { conversation, log, ask, asked, page, card } = await openCard()
  // The composer takes focus on desktop and keeps its keys; the card takes them once the user leaves it.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  // The picks are already chosen. Question 1: b; down to 2: a; down to 3: b; back up twice and change 1 to c.
  const selected = card.locator('button[aria-current="true"]')
  expect(await selected.count()).toBe(3)
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('b')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('a')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('b')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('c')
  expect(await selected.allTextContents()).toEqual([
    expect.stringContaining('leave as is'),
    expect.stringContaining('assess a way to add tools'),
    expect.stringContaining('no, change something first'),
  ])
  // `/` opens the note field without choosing anything; Enter there sends, past the undo window.
  await page.keyboard.press('/')
  await page.keyboard.type('Also rename the tab.')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('And soon.')
  await page.keyboard.press('Enter')
  // Send becomes Undo and fills over the undo window by itself, without a @starting-style transition; the picks stay.
  const undo = card.getByRole('button', { name: 'Undo' })
  const fill = undo.locator('[data-fill]')
  await page.waitForTimeout(500)
  const width = await fill.evaluate((node) => node.getBoundingClientRect().width)
  const full = await undo.evaluate((node) => node.getBoundingClientRect().width)
  expect(width).toBeGreaterThan(0)
  expect(width).toBeLessThan(full * 0.8)
  expect(await selected.count()).toBe(3)
  // Undo keeps the picks and the note; sending again opens a new window.
  await undo.click()
  const send = card.getByRole('button', {
    name: `Send: answer to message ${asked.id}`,
    exact: true,
  })
  await send.waitFor()
  expect(await card.locator('[data-note-box] textarea').inputValue()).toBe(
    'Also rename the tab.\nAnd soon.',
  )
  expect(await selected.count()).toBe(3)
  await send.click()
  await undo.waitFor()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Enter')
  const answer = async () =>
    (await log())?.messages.find((m) => m.re === asked.id && m.from === 'user')
  await until(async () => !!(await answer()))
  expect((await answer())!.text).toBe(
    "1c. Branch starts in the context: leave as is\n\n2a. Boxer's copied agents/ultimate.md: assess a way to add tools without forking it\n\n3b. Land it: no, change something first\n\nNote: Also rename the tab.\nAnd soon.",
  )
  await card.waitFor({ state: 'detached' })
  // @ultimate's turn on the answer must end first: an ask submitted while it runs steers into that turn, which
  // then answers "Noted." instead of asking again.
  await until(async () => (await answer())!.state === 'answered')

  // A fresh card opens with the picks chosen: holding Send for a second sends at once, with no undo window.
  await (await conversation.submit({ type: 'input', content: 'ask' }, context)).wait(context)
  await until(async () => (await ask())!.id !== asked.id)
  const second = (await ask())!
  const next = page.locator(`[data-questions-card="message:${second.id}"]`)
  await next.locator('fieldset').nth(2).waitFor()
  const sendNext = next.getByRole('button', {
    name: `Send: answer to message ${second.id}`,
    exact: true,
  })
  const box = (await sendNext.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  // Released early, the hold is an ordinary click: Send with its undo window.
  await page.mouse.down()
  await page.waitForTimeout(400)
  await page.mouse.up()
  await next.getByRole('button', { name: 'Undo' }).click()
  await sendNext.waitFor()
  const picked = async () =>
    (await log())?.messages.find((m) => m.re === second.id && m.from === 'user')
  const held = Date.now()
  await page.mouse.down()
  await until(async () => !!(await picked()))
  expect(Date.now() - held).toBeLessThan(2500)
  await page.mouse.up()
  await page.waitForTimeout(500)
  expect(
    (await log())?.messages.filter((m) => m.re === second.id && m.from === 'user'),
  ).toHaveLength(1)
  expect((await picked())!.text).toMatch(/^1a\. .+\n\n2a\. .+\n\n3a\. Land it: yes$/)
})

it('keeps Enter and letters on a focused link in an option preview', async () => {
  const { page, card } = await openCard()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  const selected = card.locator('button[aria-current="true"]')
  const before = await selected.allTextContents()
  const section = card.getByRole('link', { name: 'Section' })
  const first = () => section.evaluate((node) => !node.closest('[inert]'))
  expect(await first()).toBe(true)
  const external = card.locator('[data-href="https://example.com/"]')
  await external.focus()
  await page.keyboard.press('b')
  expect(await selected.allTextContents()).toEqual(before)
  await page.keyboard.press('Enter')
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  expect(await first()).toBe(true)
  await section.focus()
  await page.keyboard.press('b')
  expect(await selected.allTextContents()).toEqual(before)
  await page.keyboard.press('Enter')
  expect(await first()).toBe(true)
})

it('holds an incomplete send longer, in amber, and a tap on the card takes it back', async () => {
  const { log, asked, page, card } = await openCard()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Escape')
  await card
    .getByRole('button', { name: `Send 2 of 3: answer to message ${asked.id}`, exact: true })
    .click()
  await card.and(page.locator('[data-incomplete-send]')).waitFor()
  await card.getByText('1 unanswered').waitFor()
  await page.waitForTimeout(4000)
  const answer = async () =>
    (await log())?.messages.find((m) => m.re === asked.id && m.from === 'user')
  expect(await answer()).toBeUndefined()
  const box = (await card.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + 12)
  await card
    .getByRole('button', { name: `Send 2 of 3: answer to message ${asked.id}`, exact: true })
    .waitFor()
  expect(await page.locator('[data-incomplete-send]').count()).toBe(0)
  await page.waitForTimeout(5000)
  expect(await answer()).toBeUndefined()
})

it('sends a held answer when the page is left inside the undo window', async () => {
  const { log, asked, page, card } = await openCard()
  await card
    .getByRole('button', { name: `Send: answer to message ${asked.id}`, exact: true })
    .click()
  await card.getByRole('button', { name: 'Undo' }).waitFor()
  await page.goto('about:blank')
  const answer = async () =>
    (await log())?.messages.find((m) => m.re === asked.id && m.from === 'user')
  await until(async () => !!(await answer()))
  expect((await answer())!.text).toMatch(/^1a\. .+\n\n2a\. .+\n\n3a\. Land it: yes$/)
})

// Under load the undo window ended while the page was going away: the answer went out as an ordinary fetch, which
// the unload aborted, and the answer was lost.
it('keeps an answer that is still in flight when the page is left', async () => {
  const { log, asked, page, card } = await openCard()
  const held = Promise.withResolvers<void>()
  const requested = Promise.withResolvers<void>()
  await page.context().route('**/actions/answer', async (route) => {
    requested.resolve()
    await held.promise
    await route.continue()
  })
  await card
    .getByRole('button', { name: `Send: answer to message ${asked.id}`, exact: true })
    .click()
  await requested.promise
  await page.goto('about:blank')
  held.resolve()
  const answer = async () =>
    (await log())?.messages.find((m) => m.re === asked.id && m.from === 'user')
  await until(async () => !!(await answer()))
  expect((await answer())!.text).toMatch(/^1a\. .+\n\n2a\. .+\n\n3a\. Land it: yes$/)
})
