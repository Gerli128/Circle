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
  await expect(page.locator('.network-map')).toBeVisible()
}
async function threeD(page) {
  await page.getByRole('button', { name: '3D', exact: true }).click()
  await expect(page.locator('.loading')).toBeHidden({ timeout: 15000 })
  await expect(page.locator('.network-shell')).toBeVisible()
}
test('2D overview, full network, direct and second-degree views, filters and updates', async ({
  page,
}) => {
  await open(page)
  const status = page.locator('.graph-info span')
  await expect(page.getByText('Suggested friendship groups')).toBeVisible()
  await expect(page.locator('.network-zone h3').first()).toContainText('Suggested group')
  await page.getByLabel('Network view').selectOption('full')
  await expect(status).toContainText('20 people · 35 connections')
  const search = page.getByLabel('Find a person')
  await search.fill('00000')
  await search.press('Enter')
  await expect(status).toContainText('3 people')
  await page.getByLabel('Include second degree').check()
  await expect(status).toContainText('5 people')
  await page.getByLabel('Mutual connections with').selectOption('fixture-1')
  await expect(status).toContainText('3 people')
  await page.getByLabel('Mutual connections with').selectOption('')
  await page.click('#filters')
  await page.locator('[value=Family]').check()
  await page.locator('[value=Conflict]').check()
  await expect(status).toContainText('No matching')
  await page.getByRole('button', { name: 'Reset filters' }).click()
  await page.getByLabel('Network view').selectOption('full')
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
  await page.getByRole('button', { name: '3D', exact: true }).click()
  await expect(page.getByText(/3D unavailable/)).toBeVisible()
  await expect(page.locator('#addLink')).toHaveCount(0)
  await page.getByLabel('Network view').selectOption('full')
  await page.locator('.network-map').getByRole('button', { name: 'Zia B.' }).click()
  await expect(page.locator('dialog')).toContainText('Zia B.')
  await expect(page.locator('[data-action=connect]')).toHaveCount(0)
})

async function paint(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
}
async function projection(page) {
  await paint(page)
  return page
    .locator('canvas + canvas')
    .evaluate((canvas) => canvas.toDataURL())
}

test('rotate, pan, zoom, fit and release contexts across navigation', async ({
  page,
}) => {
  test.setTimeout(60000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page)
  await page.getByLabel('Network view').selectOption('full')
  await threeD(page)
  await page.click('#filters')
  await page.check('[value=Family]')
  await expect(page.locator('.graph-info span')).toContainText('5 connections')
  await page.check('[value=Conflict]')
  await expect(page.locator('.graph-info span')).toContainText('10 connections')
  await expect(page.locator('.loading')).toBeHidden()
  await page.click('#reset')
  await expect(page.locator('.graph-info span')).toContainText('35 connections')
  await expect(page.locator('.loading')).toBeHidden()
  await page.getByLabel('Labels', { exact: true }).uncheck()
  await page.getByLabel('Labels', { exact: true }).check()
  await page.click('#filters')
  const canvas = page.locator('.network-shell canvas').first()
  await canvas.hover({ position: { x: 50, y: 55 } })
  let before = await projection(page)
  for (const button of ['left', 'right']) {
    await page.mouse.down({ button })
    await page.mouse.move(button === 'left' ? 200 : 260, 420, { steps: 3 })
    await page.mouse.up({ button })
    const after = await projection(page)
    expect(after !== before).toBeTruthy()
    before = after
  }
  await page.mouse.wheel(0, -180)
  await expect
    .poll(async () => (await projection(page)) !== before)
    .toBeTruthy()
  await page.click('#fit')
  await paint(page)
  await expect(page.locator('#open')).toBeHidden()
  for (let i = 0; i < 3; i++) {
    const handle = await canvas.evaluateHandle((c) => c.getContext('webgl2'))
    await page.click('[data-view=Cards]')
    await expect
      .poll(() => handle.evaluate((gl) => gl.isContextLost()))
      .toBeTruthy()
    await handle.dispose()
    await page.click('[data-view=Table]')
    await page.click('[data-view=Network]')
    await page.getByLabel('Network view').selectOption('full')
    await threeD(page)
  }
})

test.describe('touch exploration', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 320, height: 700 },
    reducedMotion: 'reduce',
  })
  test('tap and open, rotate, pinch and pan across orientations', async ({
    page,
  }) => {
    test.setTimeout(60000)
    await open(page, 1)
    await page.getByLabel('Network view').selectOption('full')
    await threeD(page)
    const canvas = page.locator('.network-shell canvas').first()
    await paint(page)
    await canvas.tap()
    await expect(page.locator('dialog')).toContainText('Mira A.')
    await page.locator('dialog [data-action=close]').tap()
    await page.evaluate(
      (data) => directory.receive({ ...data, revision: '2' }),
      fixture(12),
    )
    await expect(page.locator('.loading')).toBeHidden()
    const client = await page.context().newCDPSession(page)
    for (const [width, height] of [
      [320, 700],
      [760, 390],
      [820, 1024],
    ]) {
      await page.setViewportSize({ width, height })
      await canvas.scrollIntoViewIfNeeded()
      await paint(page)
      expect(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      ).toBeTruthy()
      const box = await canvas.boundingBox()
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2
      const touch = (type, offsets) =>
        client.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: offsets.map((dx, id) => ({ id, x: x + dx, y })),
        })
      for (const [start, end] of [
        [[0], [55]],
        [
          [-40, 40],
          [-80, 80],
        ],
        [
          [-40, 40],
          [-10, 70],
        ],
      ]) {
        const before = await projection(page)
        await touch('touchStart', start)
        await touch('touchMove', end)
        await touch('touchEnd', [])
        expect((await projection(page)) !== before).toBeTruthy()
        await expect(page.locator('#open')).toBeHidden()
      }
    }
  })
})

test('a relationship draft keeps its revision across a newer snapshot', async ({
  page,
}) => {
  await open(page, 3)
  await page.click('#addLink')
  const form = page.locator('#connection')
  await form.locator('[value=Friend]').check()
  await form.locator('[name=b]').selectOption('fixture-0')
  await form.locator('button.primary').click()
  await expect(form.locator('[role=alert]')).toContainText('Choose two different people')
  await form.locator('[name=b]').selectOption('fixture-1')
  await form.locator('button.primary').click()
  await expect(form.locator('[role=alert]')).toContainText('This pair already has a connection')
  await page.locator('dialog [data-action=close]').click()
  await page.fill('[type=search]', '00000')
  await page.press('[type=search]', 'Enter')
  await page.click('#open')
  await page.locator('dialog [data-action=edge]').first().click()
  await form.locator('[value=Family]').check()
  await page.evaluate(() =>
    directory.receive({ ...snapshot, revision: '2', relationships: [] }),
  )
  await form.locator('button.primary').click()
  await expect(page.locator('dialog [data-save-error]')).toContainText(
    'Stale revision',
  )
  await expect(form.locator('[value=Family]')).toBeChecked()
  await page.locator('dialog [data-action=close]').click()
  await expect(page.locator('.graph-info')).toContainText(
    'No connections recorded',
  )
})

test('mobile viewer can inspect a pair once under either label and reset filters', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  const data = fixture(3)
  data.relationships = [{...data.relationships[0], classifications:['Roommate','Conflict'],description:'Fictional context'}]
  await mount(page, server, data, 'viewer')
  await page.click('[data-view=Network]')
  await page.getByLabel('Network view').selectOption('full')
  await page.click('#filters')
  await page.check('[value=Family]')
  await expect(page.locator('#edges')).toBeHidden()
  await page.check('[value=Roommate]')
  await page.check('[value=Conflict]')
  await page.click('#edges summary')
  const pair = page.locator('#edges button')
  await expect(pair).toHaveCount(1)
  await expect(pair).toContainText('Roommate, Conflict')
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
  await pair.click()
  const dialog = page.locator('dialog')
  for (const text of ['Mira A.', 'Leo A.', 'Roommate, Conflict','Fictional context']) await expect(dialog).toContainText(text)
  await expect(dialog.locator('form')).toHaveCount(0)
  await dialog.locator('[data-action=close]').click()
  await page.click('#reset')
  await expect(page.locator('[name=kind]:checked')).toHaveCount(0)
})
