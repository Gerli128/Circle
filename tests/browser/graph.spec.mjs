import { test, expect } from '@playwright/test'
import { fixtureServer, fixture, mount } from '../../scripts/graph-fixture.mjs'

let server
test.beforeAll(async () => {
  server = await fixtureServer()
})
test.afterAll(async () => {
  await server.close()
})
test.use({
  launchOptions: {
    executablePath: process.env.CIRCLE_TEST_CHROMIUM,
    args: ['--enable-unsafe-swiftshader'],
  },
})
async function open(page, count = 20) {
  await mount(page, server, fixture(count))
  await page.click('[data-view=Network]')
  await expect(page.locator('.loading')).toBeHidden({ timeout: 15000 })
  await expect(page.locator('.network-shell')).toBeVisible()
}
test('search, direct and component views, labels, updates and reset', async ({
  page,
}) => {
  await open(page)
  const status = page.locator('.graph-info span')
  await expect(status).toContainText('20 people · 35 connections')
  const search = page.getByLabel('Find a person')
  await search.fill('00000')
  await search.press('Enter')
  await expect(status).toContainText('3 people')
  await page.click('#group')
  await expect(status).toContainText('19 people')
  await page.click('#filters')
  await page.getByLabel('Relationship type').selectOption('Friends')
  await page.getByLabel('Minimum strength').selectOption('5')
  await page.getByLabel('Labels', { exact: true }).uncheck()
  await expect(status).toContainText('No matching')
  await page.click('#reset')
  await expect(status).toContainText('20 people')
  await page.evaluate(() =>
    directory.receive({ ...snapshot, revision: '2', relationships: [] }),
  )
  await expect(status).toContainText('No connections recorded')
  await page.evaluate(() =>
    directory.receive({
      ...snapshot,
      revision: '3',
      relationships: [],
      people: [],
    }),
  )
  await expect(status).toHaveText('No people yet')
})
test('viewer can inspect an isolate without WebGL', async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === 'webgl2' ? null : get.call(this, type, ...args)
    }
  })
  await mount(page, server, fixture(20), 'viewer')
  await page.click('[data-view=Network]')
  await expect(page.getByText(/3D unavailable/)).toBeVisible()
  await expect(page.locator('#addLink')).toHaveCount(0)
  await page.getByText(/00019/).click()
  await page.click('#open')
  await expect(page.locator('dialog')).toContainText('Zia B.')
  await expect(page.locator('[data-action=connect]')).toHaveCount(0)
})
