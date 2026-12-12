import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { expect, it } from 'vitest'
import { updateSettings } from '../../../../lib/settings.ts'
import { browserPages } from '../../../../test/e2e/browser-pages-helpers.ts'
import { fauxServer, temp, removeTemp } from '../../../../test/helpers.ts'
const newPage = browserPages(chromium)
it('organizes a project, keeps the layout on reload and opens Launcher', async () => {
  const home = await temp('sidebar-')
  await updateSettings(join(home, '.ultimate/settings.json'), (value) => {
    value.extensions = { enable: ['project-sidebar'] }
    value.onboarding = false
  })
  const server = await fauxServer({
    userHome: home,
    home: join(home, 'state'),
    projectRoot: home,
    ultimateRoot: resolve('.'),
  })
  try {
    const page = await newPage({ viewport: { width: 1280, height: 840 } })
    await page.goto(server.url)
    const rail = page.getByRole('navigation', { name: 'Project sidebar' })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await rail.hover()
    await button('Pin sidebar').click()
    await button('Unpin sidebar').waitFor()
    await button('Add section').click()
    await page.getByLabel('Section name').fill('Work')
    await button('Save').click()
    await button('Edit Work').waitFor()
    await rail.getByRole('button', { name: /^Customize / }).click()
    await button('Move to Work').click()
    const work = rail.locator('section').filter({ hasText: 'Work' })
    await work.getByRole('button', { name: /^Customize / }).waitFor()
    await work.getByRole('button', { name: /^Customize / }).click()
    await page.getByLabel('Project color').fill('#b87984')
    await button('Save').click()
    await work.locator('[style*="rgb(184, 121, 132)"]').waitFor()
    await page.reload()
    await page.locator('#resume').waitFor({ state: 'detached' })
    await button('Unpin sidebar').waitFor()
    expect(await work.getByRole('button', { name: /^Customize / }).count()).toBe(1)
    await work.locator('[style*="rgb(184, 121, 132)"]').waitFor()
    await work.locator('[draggable="true"]').dragTo(rail.getByText('General', { exact: true }))
    const general = rail.locator('section').filter({ hasText: 'General' })
    await general.getByRole('button', { name: /^Customize / }).click()
    await page.getByLabel('Upload icon').setInputFiles({
      name: 'project.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aIh0AAAAASUVORK5CYII=',
        'base64',
      ),
    })
    await page.getByAltText('Project icon', { exact: true }).waitFor()
    await button('Save').click()
    await general.locator('img').waitFor()
    await rail.getByRole('button', { name: 'New project' }).click()
    await page.locator('[data-launcher-dialog]').waitFor()
  } finally {
    await server.close()
    await removeTemp(home)
  }
})
