import type { ConversationId } from '@earendil-works/pi-durable'
// "answer" on a question in To-dos opens the asker's conversation with the question's card at the top of the view. It
// once left the view at the bottom: clearing the request re-ran the effect whose cleanup cancelled the reveal's frame.
// The card must also land below the pinned prompt strip, which arrives after the jump, not at the top of the response
// that asked, whose text comes first; a short question at the end needs room below it to get there. That room once came a
// render late: the scroll clamped at the bottom, and under load the stick-to-bottom lock took it before the hold moved
// again, leaving the newest question below the strip. A link to a question,
// `?conversation=<c>&message=<m>`, once opened the conversation at its end, leaving the question to look for.
import { join } from 'node:path'
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { chromium } from 'playwright-core'
import type { Page } from 'playwright-core'
import { afterEach, expect, it } from 'vitest'
import { browserBinary } from '../../../browser/server.ts'
import { Started } from '../../../messages/addresses.ts'
import { Messages } from '../../../messages/api.ts'
import { context } from '../../../../server/harness.ts'
import { prebuiltServer, post, removeTemp, temp, until } from '../../../../test/helpers.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) await close()
})

const step = (n: number) =>
  `## Step ${n}\n\n${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(12)}\n\n- one\n- two\n- three`

/**
 * A branch asking a question between long answers, a second branch whose question is its newest entry (a branch keeps
 * one open card, so the two come from two branches), another conversation, and a browser.
 */
async function setup() {
  const home = await temp('ultimate-question-reveal-')
  cleanup.push(() => removeTemp(home))
  const server = await prebuiltServer({
    userHome: home,
    home: join(home, 'state'),
    port: 0,
  })
  cleanup.push(() => server.close())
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
  const log = () => server.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context)
  const asked = (await log())!.messages.filter((message) => message.to === 'user')
  expect(asked).toHaveLength(2)

  const browser = await chromium.launch({
    executablePath: await browserBinary(),
    headless: true,
    // Keep the profile in the test's TMPDIR, but let Chromium put its singleton socket in the short system temp path.
    env: { ...process.env, TMPDIR: undefined },
  })
  cleanup.push(() => browser.close())
  return { server, branch, other, asked, browser }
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
  const { server, other, asked, browser } = await setup()
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`${server.url}/?conversation=${other}`)
  // From another conversation, then within the branch: the Inbox's Open in branch.
  for (const { id } of asked) {
    await page.locator('[data-inbox-sidebar]:visible').click()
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
  const { server, branch, asked, browser } = await setup()
  const [{ id }] = asked
  // A phone, opened cold by the link: the page mounts the transcript after the overlay that reveals.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await page.goto(`${server.url}/?conversation=${branch}&message=${id}`)
  expect(await drift(page, id)).toBeLessThan(4)
  // A reload opens the conversation as usual.
  expect(new URL(page.url()).search).toBe(`?conversation=${branch}`)
})
