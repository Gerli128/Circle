import { test, expect } from '@playwright/test'
import { createServer } from 'vite'

let vite
test.beforeAll(async () => {
  vite = await createServer({
    server: { host: '127.0.0.1', port: 0, hmr: false, open: false },
    define: {
      'import.meta.env.VITE_CIRCLE_DAILY_LOGIN': JSON.stringify('true'),
      'import.meta.env.VITE_SUPABASE_URL': 'location.origin',
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify('fictional-publishable-key'),
    },
  })
  await vite.listen()
})

test.afterAll(async () => {
  await vite?.close()
})

test('username sign-in requires both passwords and clears them on failure', async ({ page }) => {
  await page.route('**/api/session', route => route.fulfill({ status: 401, json: {
    error: 'Username or passwords were not accepted.',
  } }))
  await page.goto(vite.resolvedUrls.local[0])
  const username = page.getByRole('textbox', { name: 'Username' })
  const password = page.getByLabel('Personal password')
  const dailyPassword = page.getByLabel('Today’s shared password')
  const submit = page.getByRole('button', { name: 'Sign in', exact: true })
  await expect(page.locator('#gate input')).toHaveCount(3)
  await username.fill('fictional-editor')
  await dailyPassword.fill('Fixture daily password')
  await password.fill('Fixture personal password')
  const [request] = await Promise.all([
    page.waitForRequest(request => request.url().endsWith('/api/session') && request.postDataJSON()?.action === 'login'),
    submit.click(),
  ])
  expect(request.postDataJSON()).toEqual({ action: 'login', username: 'fictional-editor', password: 'Fixture personal password', dailyPassword: 'Fixture daily password' })
  await expect(page.getByRole('status')).toContainText('Username or passwords were not accepted.')
  await expect(username).toHaveValue('fictional-editor')
  await expect(password).toHaveValue('')
  await expect(dailyPassword).toHaveValue('')
})

test('an open directory returns to sign-in at the daily deadline while offline', async ({ page }) => {
  const now = new Date('2026-12-27T15:59:50Z')
  const deadline = +now / 1000 + 10
  await page.clock.install({ time: now })
  await page.route('**/api/session', route => route.fulfill({
    json: { idle: { id: 'fixture', version: now.toISOString(), remaining: 300000 }, accessToken: 'fictional-token', userId: 'fictional-user', expiresAt: deadline, dailyExpiresAt: deadline },
  }))
  await page.route('**/rest/v1/rpc/circle_access', route => route.fulfill({
    json: { role: 'editor', unlocked: true },
  }))
  await page.route('**/rest/v1/rpc/circle_snapshot', route => route.fulfill({
    json: { revision: '1', people: [], notes: [], relationships: [] },
  }))
  await page.goto(vite.resolvedUrls.local[0])
  const cards = page.getByRole('button', { name: 'Cards' })
  await expect(cards).toBeVisible()
  await page.context().setOffline(true)
  await page.clock.fastForward(11000)
  await expect(cards).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Username' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Your daily session expired.')
})

async function idleFixture(context, page) {
  const start = Date.parse('2026-12-27T10:00:00Z')
  await page.clock.install({ time: start - 1000 })
  await page.clock.pauseAt(start)
  const state = { reports: 0, snapshots: 0, writes: 0, last: start }
  const grant = now => ({ id: 'one', version: new Date(state.last).toISOString(), remaining: state.last + 300000 - now })
  await context.route('**/api/session', async route => {
    const now = await route.request().frame().evaluate(() => Date.now())
    return route.fulfill({ json: { idle: grant(now), accessToken: 'fake', userId: 'fiction', expiresAt: start / 1000 + 3600 } })
  })
  await context.route('**/rest/v1/rpc/*', async route => {
    const name = route.request().url().split('/').pop()
    if (name === 'circle_idle') {
      const now = await route.request().frame().evaluate(() => Date.now())
      if (!route.request().postDataJSON()?.previous) return route.fulfill({ json: grant(now) })
      state.reports++
      state.last = now
      return route.fulfill({ json: grant(now) })
    }
    if (name === 'circle_snapshot') {
      state.snapshots++
      if (state.hold) await state.hold
      return route.fulfill({ json: { revision: String(state.snapshots),
        people: [{ id: 'a', english_name: 'Fictional Willow', student_id: '001', room: 'A-253', photo_key: 'test/photo.jpg' }],
        notes: [], relationships: [] } })
    }
    if (name === 'circle_apply') {
      state.writes++
      await state.save
      return route.fulfill({ json: '2' })
    }
    return route.fulfill({ json: { role: 'editor', unlocked: true } })
  })
  await context.route('**/storage/v1/**', route => route.fulfill({ contentType: 'image/jpeg', body: 'fixture' }))
  await context.addInitScript(() => {
    window.photos = new Set()
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = blob => { const url = create(blob); window.photos.add(url); return url }
    URL.revokeObjectURL = url => { window.photos.delete(url); revoke(url) }
  })
  state.open = async tab => {
    await tab.goto(vite.resolvedUrls.local[0])
    await expect(tab.getByRole('button', { name: 'Cards' })).toBeVisible()
  }
  await state.open(page)
  return state
}

test('refresh, reopening, polling and mouse movement preserve the original boundary', async ({ context, page }) => {
  const state = await idleFixture(context, page)
  await page.clock.runFor(31000)
  await expect.poll(() => state.snapshots).toBeGreaterThan(1)
  await page.reload()
  await expect(page.locator('#app')).toBeVisible()
  await page.mouse.move(150, 90)
  const other = await context.newPage()
  await state.open(other)
  await page.close()
  await other.clock.fastForward(268999)
  await expect(other.locator('#app')).toBeVisible()
  await other.clock.fastForward(1)
  await expect(other.getByLabel('Username')).toBeVisible()
  await other.mouse.click(50, 50)
  expect(state.reports).toBe(0)
  await other.reload()
  await expect(other.getByText('Sign in', { exact: true })).toBeEnabled()
  await expect(other.getByLabel('Username')).toBeVisible()
})

test('last-second input keeps both tabs active, then sign-out clears both', async ({ page, context }) => {
  const state = await idleFixture(context, page)
  const other = await context.newPage()
  await state.open(other)
  await page.clock.fastForward(299000)
  await page.keyboard.press('a')
  await expect.poll(() => other.evaluate(() => localStorage.getItem('circle-idle:one'))).toBeTruthy()
  await page.clock.fastForward(2000)
  for (const tab of [page, other]) await expect(tab.locator('#app')).toBeVisible()
  expect(state.reports).toBe(1)
  await other.getByRole('button', { name: 'Sign out' }).click()
  for (const tab of [page, other]) await expect(tab.getByLabel('Username')).toBeVisible()
})

test('hidden and frozen page discards draft, photo URLs and delayed snapshot on wake', async ({ page, context }) => {
  const state = await idleFixture(context, page)
  await page.getByRole('textbox', { name: 'Search or command' }).fill('001')
  await expect.poll(() => page.evaluate(() => window.photos.size)).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Table', exact: true }).click()
  await page.getByText('Edit table').click()
  await page.getByLabel(/Room \(include building\) row/).fill('B-123')
  await expect.poll(() => page.evaluate(() => window.photos.size)).toBeGreaterThan(0)
  let release
  state.hold = new Promise(resolve => { release = resolve })
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => state.snapshots).toBeGreaterThan(1)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    document.dispatchEvent(new Event('freeze'))
  })
  await expect(page.locator('#app')).toBeHidden()
  await page.clock.setSystemTime(new Date('2026-12-27T10:06:00Z'))
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('resume'))
  })
  await expect(page.getByLabel('Username')).toBeVisible()
  release()
  await page.clock.runFor(100)
  await expect(page.locator('#app,dialog,input[value="B-123"]')).toHaveCount(0)
  expect(await page.evaluate(() => window.photos.size)).toBe(0)
  expect(state.writes).toBe(0)
})

test('pending profile response cannot restore private DOM or retry after timeout', async ({ context, page }) => {
  const state = await idleFixture(context, page)
  let finish
  state.save = new Promise(resolve => { finish = resolve })
  await page.getByRole('textbox', { name: 'Search or command' }).fill('001')
  await page.getByText('Open full profile').click()
  await page.getByText('Edit profile').click()
  await page.locator('[name=room]').fill('B-999')
  await page.getByText('Save profile').click()
  await expect.poll(() => state.writes).toBe(1)
  await page.clock.fastForward(301000)
  await expect(page.getByLabel('Username')).toBeVisible()
  const received = page.waitForResponse(response => response.url().endsWith('/circle_apply'))
  finish()
  await received
  await page.clock.runFor(100)
  await expect(page.locator('dialog,#app')).toHaveCount(0)
  expect(state.writes).toBe(1)
})

test('back and forward after a suspended session cannot reveal the previous directory', async ({ context, page }) => {
  await idleFixture(context, page)
  await page.goto('about:blank')
  await page.clock.fastForward(301000)
  await page.goBack()
  await expect(page.getByText('Sign in', { exact: true })).toBeEnabled()
  await expect(page.locator('#app')).toHaveCount(0)
  await page.goForward()
  await page.goBack()
  await expect(page.getByText('Sign in', { exact: true })).toBeEnabled()
  await expect(page.locator('#app')).toHaveCount(0)
})

test('trusted clicks, wheel scrolling and typing sustain a session over multiple idle periods', async ({ page, context }) => {
  const state = await idleFixture(context, page)
  const inputs = [
    () => page.getByRole('button', { name: 'Cards', exact: true }).click(),
    () => page.mouse.wheel(0, 80),
    () => page.keyboard.press('ArrowDown'),
  ]
  for (const [i, interact] of inputs.entries()) {
    await page.clock.fastForward(240000)
    await interact()
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('circle-idle:one'))?.version))
      .toBe(new Date(Date.parse('2026-12-27T10:00:00Z') + (i + 1) * 240000).toISOString())
    await expect(page.locator('#app')).toBeVisible()
  }
  expect(state.reports).toBe(3)
  await page.clock.fastForward(300000)
  await expect(page.getByLabel('Username')).toBeVisible()
})

test('a suspended page checks elapsed time before processing the first click', async ({ page, context }) => {
  const state = await idleFixture(context, page)
  await page.clock.setSystemTime(new Date('2026-12-27T10:05:00Z'))
  await page.mouse.click(100, 100)
  await expect(page.getByLabel('Username')).toBeVisible()
  expect(state.reports).toBe(0)
})

test('a keyboard commit acknowledged after expiry cannot reopen the grid or submit twice', async ({
  context,
  page,
}) => {
  const state = await idleFixture(context, page)
  let finish
  state.save = new Promise((resolve) => {
    finish = resolve
  })
  await page.locator('[data-view=Table]').click()
  await page.getByText('Edit table').click()
  const room = page.getByLabel('Room (include building) row 1')
  await room.fill('B-999')
  await room.press('Tab')
  await expect.poll(() => state.writes).toBe(1)
  await page.clock.fastForward(301000)
  await expect(page.getByLabel('Username')).toBeVisible()
  const received = page.waitForResponse((response) => response.url().endsWith('/circle_apply'))
  finish()
  await received
  await page.clock.runFor(100)
  await expect(page.locator('dialog,#app')).toHaveCount(0)
  expect(state.writes).toBe(1)
})
