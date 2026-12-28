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

test('username sign-in asks for two fields and clears a failed password', async ({ page }) => {
  await page.route('**/api/session', route => route.fulfill({ status: 401, json: {
    error: 'Username or daily password was not accepted.',
  } }))
  await page.goto(vite.resolvedUrls.local[0])
  const username = page.getByRole('textbox', { name: 'Username' })
  const password = page.getByLabel('Today’s calculated password')
  const submit = page.getByRole('button', { name: 'Sign in', exact: true })
  await expect(page.locator('#gate input')).toHaveCount(2)
  await username.fill('fictional-editor')
  await password.fill('Invalid example')
  const [request] = await Promise.all([
    page.waitForRequest(request => request.url().endsWith('/api/session') && request.postDataJSON()?.action === 'login'),
    submit.click(),
  ])
  expect(request.postDataJSON()).toEqual({ action: 'login', username: 'fictional-editor', password: 'Invalid example' })
  await expect(page.getByRole('status')).toContainText('Username or daily password was not accepted.')
  await expect(username).toHaveValue('fictional-editor')
  await expect(password).toHaveValue('')
})

test('an open directory returns to sign-in at the daily deadline while offline', async ({ page }) => {
  const now = new Date('2026-12-27T15:59:50Z')
  const deadline = +now / 1000 + 10
  await page.clock.install({ time: now })
  await page.route('**/api/session', route => route.fulfill({
    json: { accessToken: 'fictional-token', userId: 'fictional-user', expiresAt: deadline, dailyExpiresAt: deadline },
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
