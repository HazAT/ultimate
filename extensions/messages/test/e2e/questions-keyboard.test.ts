// Answers a three-question card in a real browser with only the keyboard: letter keys choose, ↑/↓ move between
// questions, Enter sends; the reply reaches @ultimate in the message's own numbering, with the note field's text after it.
// The card opens with the picks chosen; Send turns into Undo over the undo window, holding Send for a second sends at
// once, and leaving the page inside the undo window still sends the answer.
import { join } from 'node:path'
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import type { JsonValue } from '@earendil-works/chord/json'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { chromium, devices } from 'playwright-core'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { Started } from '../../addresses.ts'
import { Standing } from '../../../subagents/api.ts'
import { browserPages } from '../../../../test/e2e/browser-pages-helpers.ts'
import { Messages } from '../../api.ts'
import { context } from '../../../../server/harness.ts'
import { prebuiltServer, post, temp, until } from '../../../../test/helpers.ts'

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
        preview:
          '[Docs](https://example.com), [Section](#section) and [Keys](#open-shortcuts.open)\n\n```sh\nls\n```',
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

let server: Awaited<ReturnType<typeof prebuiltServer>>
beforeAll(async () => {
  const home = await temp('ultimate-questions-')
  server = await prebuiltServer({ userHome: home, home: join(home, 'state') })
})
afterAll(async () => server?.close())
beforeEach(async () => {
  await server.harness.commit(async (tx) => {
    delete (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
    ;(await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages = []
  }, context)
})
const newPage = browserPages(chromium)
const log = () => server.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context)

async function openCard() {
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
  const ask = async () => (await log())?.messages.findLast((m) => m.to === 'user' && m.reply)
  await until(async () => !!(await ask()))
  const asked = (await ask())!

  const page = await newPage({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  })
  await page.goto(`${server.url}/?conversation=${ultimate}`)
  const card = page.locator(`[data-questions-card="message:${asked.id}"]`)
  await card.locator('fieldset').nth(2).waitFor()
  return { conversation, ask, asked, page, card }
}

it('answers a decisions card with letters, arrows and Enter', async () => {
  const { conversation, ask, asked, page, card } = await openCard()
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
  // `/` opens the note field without choosing anything; Enter there breaks the line, ⌘/Ctrl+Enter sends.
  await page.keyboard.press('/')
  await page.keyboard.type('Also rename the tab.')
  await page.keyboard.press('Enter')
  await page.keyboard.type('And soon.')
  await page.keyboard.press('ControlOrMeta+Enter')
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
  await sendNext.click()
  await next.getByRole('button', { name: 'Undo' }).click()
  await sendNext.waitFor()
  const picked = async () =>
    (await log())?.messages.find((m) => m.re === second.id && m.from === 'user')
  await sendNext.hover()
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
  await until(async () => (await picked())!.state === 'answered')
})

it('keeps Enter and letters on a focused control in an option preview', async () => {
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
  await card.getByTitle('Copy code').focus()
  await page.keyboard.press('b')
  await page.keyboard.press('Enter')
  expect(await selected.allTextContents()).toEqual(before)
  expect(await first()).toBe(true)
  await card.locator('button[data-open-place]').focus()
  await page.keyboard.press('b')
  expect(await selected.allTextContents()).toEqual(before)
  await page.keyboard.press('Enter')
  await card.waitFor({ state: 'hidden' })
})

it('sends a held answer when the page is left inside the undo window', async () => {
  const { asked, page, card } = await openCard()
  await card
    .getByRole('button', { name: `Send: answer to message ${asked.id}`, exact: true })
    .click()
  await card.getByRole('button', { name: 'Undo' }).waitFor()
  await page.goto('about:blank')
  const answer = async () =>
    (await log())?.messages.find((m) => m.re === asked.id && m.from === 'user')
  await until(async () => !!(await answer()))
  expect((await answer())!.text).toMatch(/^1a\. .+\n\n2a\. .+\n\n3a\. Land it: yes$/)
  await until(async () => (await answer())!.state === 'answered')
})

// Under load the undo window ended while the page was going away: the answer went out as an ordinary fetch, which
// the unload aborted, and the answer was lost.
it('keeps an answer that is still in flight when the page is left', async () => {
  const { asked, page, card } = await openCard()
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
  await until(async () => (await answer())!.state === 'answered')
})

const step = (n: number) =>
  `## Step ${n}\n\n${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(12)}\n\n- one\n- two\n- three`

/**
 * A branch asking a question between long answers, a second branch whose question is its newest entry (a branch keeps
 * one open card, so the two come from two branches), another conversation, and a browser.
 */
async function setupReveal() {
  // The branch asks with its reasoning first, as models do; anything else gets a long answer.
  let steps = 0
  const route: FauxResponseFactory = (transcript) => {
    server.host.faux!.appendResponses([route])
    const last = transcript.messages.at(-1)!
    if (last.role === 'user' && typeof last.content === 'string' && last.content.startsWith('ask'))
      return fauxAssistantMessage(
        [
          fauxText(`Here is my assessment. ${'It weighs both ways. '.repeat(20)}`),
          fauxToolCall('ask', {
            text: `${last.content}: one decision before I go on.`,
            questions: [
              {
                text: 'Which way?',
                kind: 'choice',
                ref: '1',
                options: [
                  { label: 'this way', key: 'a', recommended: true },
                  { label: 'that way', key: 'b' },
                ],
              },
            ],
          }),
        ],
        { stopReason: 'toolUse' },
      )
    return fauxAssistantMessage(last.role === 'user' ? step(++steps) : 'Waiting on you.')
  }
  server.host.faux!.setResponses([route])
  const created = async () =>
    (await post(server, '/api/conversations', {})).data.id as ConversationId
  const [branch, late, other] = [await created(), await created(), await created()]
  // Started by another conversation, the branches may ask the user.
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Started, branch)).by = other
    ;(await tx.doc(Started, late)).by = other
  }, context)
  const say = async (id: number, content: string) =>
    (
      await (await server.harness.conversation(id as ConversationId, context))!.submit(
        { type: 'input', content },
        context,
      )
    ).wait(context)
  // One question sits between long answers, far above the bottom the conversation opens at; the other is the newest.
  for (const content of ['one', 'two', 'ask early', 'three', 'four', 'five', 'six'])
    await say(branch, content)
  for (const content of ['one', 'two', 'ask last']) await say(late, content)
  await say(other, 'hello')
  const asked = (await log())!.messages.filter((message) => message.to === 'user')
  expect(asked).toHaveLength(2)

  return { branch, other, asked }
}

/** How far a card's top sits below the pinned strip's bottom, or below the transcript's top on a phone, which pins no strip. */
const gap = (page: Page, id: number) =>
  page.evaluate((message) => {
    const card = document.querySelector(`[data-message-outgoing="${message}"]`)
    const strip = document.querySelector('[data-ui="pinned-prompt"]')
    const top = strip
      ? strip.getBoundingClientRect().bottom
      : document.querySelector('[data-ui="transcript"]')?.parentElement?.getBoundingClientRect().top
    return card && top !== undefined ? card.getBoundingClientRect().top - top : Number.NaN
  }, id)

/**
 * How far a revealed card settles from the strip plus the bubble's own top margin, which should be the only space
 * between them, and stay so.
 */
async function drift(page: Page, id: number) {
  await until(async () => Math.abs((await gap(page, id)) - 8) < 4, 10_000)
  await page.waitForTimeout(500)
  return Math.abs((await gap(page, id)) - 8)
}

it('brings the question card to the top of the view below the pinned strip', async () => {
  const { other, asked } = await setupReveal()
  const page = await newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`${server.url}/?conversation=${other}`)
  // From another conversation, then within the branch: the Inbox's Open in branch.
  for (const { id } of asked) {
    await page.locator('[data-inbox-sidebar]').click()
    await page.locator(`[data-inbox-row="${id}"]`).click()
    await page.locator(`[data-inbox-item="${id}"] button:has-text("Open in branch")`).click()
    expect(await drift(page, id)).toBeLessThan(4)
  }
  // After both reveals, the room a reveal added below the last row goes with the way back to the end.
  await page.locator('[aria-label="Scroll to bottom"]').click()
  const end = () =>
    page.evaluate(() => {
      const transcript = document.querySelector('[data-ui="transcript"]')!
      const scroll = transcript.parentElement!
      const rows = transcript.querySelectorAll(':scope > [data-entry-id]')
      return {
        atEnd: scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 1,
        below:
          scroll.getBoundingClientRect().bottom -
          rows[rows.length - 1].getBoundingClientRect().bottom,
      }
    })
  await until(async () => (await end()).atEnd, 5_000)
  // Below the last row is only the transcript's own bottom padding and the live line, never the reveal's room.
  const { below } = await end()
  expect(below).toBeGreaterThanOrEqual(0)
  expect(below).toBeLessThan(120)
})

it('opens a question link at the question, once', async () => {
  const { branch, asked } = await setupReveal()
  const [{ id }] = asked
  // A phone, opened cold by the link: the page mounts the transcript after the overlay that reveals.
  const page = await newPage({ viewport: { width: 390, height: 844 } })
  await page.goto(`${server.url}/?conversation=${branch}&message=${id}`)
  expect(await drift(page, id)).toBeLessThan(4)
  // A reload opens the conversation as usual.
  expect(new URL(page.url()).search).toBe(`?conversation=${branch}`)
})

it('sends the answer when a phone tap lands on the edge of Send', async () => {
  const ask: FauxResponseFactory = () =>
    fauxAssistantMessage(
      [
        fauxToolCall('ask', {
          text: 'Ready to print?',
          questions: [
            {
              text: 'Send it to the printer?',
              kind: 'choice',
              ref: '1',
              options: [
                { label: 'Go, send it', key: 'a', recommended: true },
                { label: 'Not now', key: 'b' },
              ],
            },
          ],
        }),
      ],
      { stopReason: 'toolUse' },
    )
  server.host.faux!.setResponses([ask, fauxAssistantMessage('Noted.')])
  const { data } = await post(server, '/api/extensions/subagents/actions/standing', {
    args: { name: 'ultimate' },
  })
  const ultimate = data.result as ConversationId
  const conversation = (await server.harness.conversation(ultimate, context))!
  await (await conversation.submit({ type: 'input', content: 'ask' }, context)).wait(context)
  const asked = async () => (await log())?.messages.findLast((m) => m.to === 'user' && m.reply)
  await until(async () => !!(await asked()))
  const { id } = (await asked())!

  const page = await newPage({ ...devices['Pixel 7'] })
  await page.goto(`${server.url}/?inbox=${id}`)
  const send = page
    .locator(`[data-questions-card="message:${id}"]`)
    .getByRole('button', { name: `Send: answer to message ${id}`, exact: true })
  await send.waitFor()
  const box = (await send.boundingBox())!
  const finger = [{ x: box.x + box.width / 2, y: box.y + box.height + 4, radiusX: 8, radiusY: 8 }]
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: finger })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })

  const answer = async () => (await log())?.messages.find((m) => m.re === id && m.from === 'user')
  await until(async () => !!(await answer()))
  expect((await answer())!.text).toBe('1a. Send it to the printer?: Go, send it')
  await until(async () => (await answer())!.state === 'answered')
})

const body = Array.from(
  { length: 8 },
  (_, index) =>
    `## Section ${index + 1}\n\n${'It weighs both ways and the numbers move. '.repeat(10)}\n`,
).join('\n')

/** How much taller than the window the document is, and whether the reading pane itself scrolls. */
const layout = (page: Page) =>
  page.evaluate(() => {
    const item = document.querySelector('[data-inbox-item]')!
    const pane = [item, ...item.querySelectorAll('*')].find(
      (element) => getComputedStyle(element).overflowY === 'auto',
    )!
    return {
      beyond: document.documentElement.scrollHeight - innerHeight,
      paneScrolls: pane.scrollHeight > pane.clientHeight,
    }
  })

/** A branch asking five questions in one long message, whose card fills more than a window. */
async function setupBoard() {
  const route: FauxResponseFactory = (transcript) => {
    server.host.faux!.appendResponses([route])
    const last = transcript.messages.at(-1)!
    if (
      last.role === 'user' &&
      Array.isArray(last.content) &&
      last.content[0]?.type === 'text' &&
      last.content[0].text === 'ask the user'
    )
      return fauxAssistantMessage(
        [
          fauxText(`${body}Five decisions before I go on.`),
          fauxToolCall('ask', {
            text: `${body}Five decisions before I go on.`,
            images: 'latest',
            questions: Array.from({ length: 5 }, (_, index): JsonValue => ({
              text: `Decision ${index + 1}: where should it sit, and how should it move?`,
              kind: 'choice',
              ref: String(index + 1),
              options: [
                {
                  label: 'in the sidebar, just under the project whose files are currently open',
                  detail:
                    'This keeps the decision close to the files without taking up room in the status line.',
                  key: 'a',
                  recommended: true,
                },
                { label: 'in the status line at the bottom', key: 'b', recommended: false },
              ],
            })),
          }),
        ],
        { stopReason: 'toolUse' },
      )
    return fauxAssistantMessage('Fine.')
  }
  server.host.faux!.setResponses([route])
  const created = async () =>
    (await post(server, '/api/conversations', {})).data.id as ConversationId
  const [branch, other] = [await created(), await created()]
  // Started by another conversation, the branch may ask the user.
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Started, branch)).by = other
  }, context)
  const conversation = (await server.harness.conversation(branch, context))!
  await (await conversation.submit({ type: 'input', content: 'one' }, context)).wait(context)
  await (
    await conversation.submit(
      {
        type: 'input',
        content: [
          { type: 'text', text: 'ask the user' },
          {
            type: 'image',
            mimeType: 'image/png',
            data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK/cAAAAASUVORK5CYII=',
          },
        ],
      },
      context,
    )
  ).wait(context)
  // The asking conversation's card names the message; the same card is the Inbox's item.
  const probe = await newPage()
  await probe.goto(`${server.url}/?conversation=${branch}`)
  const card = probe.locator('[data-message-outgoing]').first()
  await card.waitFor()
  const message = Number(await card.getAttribute('data-message-outgoing'))
  expect(message).toBeGreaterThan(0)
  await probe.close()
  return { branch, message }
}

it('opens deep links and keeps scrolling and answer keys in the reading pane', async () => {
  const { branch, message } = await setupBoard()
  const clipped: string[] = []
  const optionLines: Record<number, number> = {}
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const page = await newPage({ viewport })
    // `?inbox=` opens the surface at the message, which is how a phone reaches an item.
    await page.goto(`${server.url}/?conversation=${branch}&inbox=${message}`)
    const pane = page.locator(`[data-inbox-item="${message}"]`)
    const row = page.locator(`[data-inbox-row="${message}"]`)
    await pane.waitFor()
    await page.waitForURL((url) => !url.searchParams.has('inbox'))
    const prose = pane.getByText('Five decisions before I go on.')
    const image = pane.getByRole('img', { name: 'Forwarded image 1' })
    await image.waitFor()
    const bodyStyle = await prose.evaluate((paragraph) => {
      const wrapper = paragraph.closest('[data-message-body]')!
      const style = getComputedStyle(wrapper)
      return [style.padding, style.fontSize, style.lineHeight]
    })
    const thumbnailBorder = await image.evaluate(
      (img) => getComputedStyle(img.closest('button')!.parentElement!).borderTopWidth,
    )
    expect({ bodyStyle, thumbnailBorder }).toEqual({
      bodyStyle: ['0px', '15px', '24px'],
      thumbnailBorder: '0px',
    })
    const { beyond, paneScrolls } = await layout(page)
    // The message and its card make the pane scroll: without that this test could pass with nothing to overflow.
    expect(paneScrolls).toBe(true)
    expect(beyond).toBeLessThanOrEqual(0)
    clipped.push(
      ...(await pane
        .locator('fieldset button')
        .evaluateAll((buttons) =>
          buttons
            .filter((button) => button.scrollWidth > button.clientWidth)
            .map((button) => button.textContent ?? ''),
        )),
    )
    optionLines[viewport.width] = await pane
      .getByText('in the sidebar, just under the project whose files')
      .first()
      .evaluate(
        (span) =>
          span.getBoundingClientRect().height / parseFloat(getComputedStyle(span).lineHeight),
      )
    if (viewport.width === 390) {
      await pane.getByRole('button', { name: 'Back to the inbox' }).click()
      await pane.waitFor({ state: 'hidden' })
      await row.click()
      await pane.waitFor()
    } else {
      await row.click()
      await page.keyboard.press('2')
      await pane
        .locator('button[aria-current="true"]', { hasText: 'in the status line at the bottom' })
        .first()
        .waitFor()
    }
    await page.close()
  }
  expect(clipped).toEqual([])
  expect(optionLines[1440]).toBeLessThan(1.5)
  expect(optionLines[390]).toBeGreaterThan(1.5)
})
