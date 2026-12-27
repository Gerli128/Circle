import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { adminClient, connect } from '../../scripts/operations.mjs'

const password = 'Fictional-Browser-Only-21!'

async function createAccount(admin, role) {
  const email = `browser-${role}-${randomUUID()}@example.com`
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  expect(created.error).toBeNull()
  const assigned = await admin.from('circle_members').insert({ user_id: created.data.user.id, role })
  expect(assigned.error).toBeNull()
  return { id: created.data.user.id, email }
}

async function login(page, email) {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Email' }).fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  const [response] = await Promise.all([
    page.waitForResponse(result =>
      result.url().endsWith('/api/session') && result.request().postDataJSON()?.action === 'login',
    ),
    page.getByRole('button', { name: 'Sign in', exact: true }).click(),
  ])
  if (!response.ok()) {
    const result = await response.json().catch(() => ({}))
    throw new Error(`Session endpoint returned HTTP ${response.status()}. ${result.error ?? ''}`)
  }
  try {
    await expect(page.getByRole('button', { name: 'Cards', exact: true })).toBeVisible({ timeout: 15000 })
  } catch (error) {
    const messages = await page.locator('.session-notice, #gate h1, .sync-line').allTextContents()
    throw new Error('Directory did not open. '+messages.join(' '), { cause: error })
  }
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 15000 })
}

async function saveFrom(page, button) {
  const [response] = await Promise.all([
    page.waitForResponse(result => result.url().endsWith('/rpc/circle_apply')),
    button.click(),
  ])
  if (!response.ok()) {
    const result = await response.json().catch(() => ({}))
    throw new Error(`Directory save returned HTTP ${response.status()} (${result.code ?? 'unknown'}). ${result.message ?? ''}`)
  }
}

test('two browsers share edits and prevent a stale table draft from overwriting a profile', async ({ browser }) => {
  for (const raw of [process.env.CIRCLE_ORIGIN, process.env.VITE_SUPABASE_URL]) {
    expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(raw).hostname)
  }
  const admin = adminClient()
  const [editor, second, viewer] = await Promise.all([
    createAccount(admin, 'editor'), createAccount(admin, 'editor'), createAccount(admin, 'viewer'),
  ])
  const db = await connect()
  const marker = randomUUID().slice(0, 8)
  const name = 'Fictional Cypress '+marker
  const otherName = 'Fictional Harbor '+marker
  const contexts = await Promise.all([browser.newContext(), browser.newContext(), browser.newContext()])
  const [left, right, readOnly] = await Promise.all(contexts.map(context => context.newPage()))
  try {
    const logins = await Promise.allSettled([login(left, editor.email), login(right, second.email), login(readOnly, viewer.email)])
    for (const loginResult of logins) if (loginResult.status === 'rejected') throw loginResult.reason
    const search = left.getByRole('textbox', { name: 'Search or command' })
    await search.fill(`/add #name: ${name} #student id: 00${marker} #room: A-253`)
    await search.press('Enter')
    await saveFrom(left, left.getByRole('button', { name: 'Confirm creation' }))
    await expect(left.getByRole('dialog').getByRole('heading', { name, exact: true })).toBeVisible()
    await left.getByRole('dialog').getByRole('button', { name: 'Add note' }).click()
    await left.getByRole('textbox', { name: 'Note', exact: true }).fill('Fictional note for the browser test')
    await left.getByRole('button', { name: 'Save note' }).click()
    await expect(left.getByText('Fictional note for the browser test', { exact: true })).toBeVisible()
    await left.getByRole('dialog').getByRole('button', { name: 'Close' }).click()

    await right.getByRole('button', { name: 'Table', exact: true }).click()
    await expect(right.getByRole('cell', { name, exact: true })).toBeVisible()
    await right.getByRole('button', { name: 'Edit table' }).click()
    const row = right.getByRole('row').filter({ has: right.locator('input[value="'+name+'"]') })
    await row.getByLabel(/Room \(include building\) row/).fill('A-254')

    await search.fill(name)
    await left.getByRole('button', { name: 'Open full profile' }).click()
    await left.getByRole('button', { name: 'Edit profile' }).click()
    await left.getByRole('textbox', { name: 'Room (include building)' }).fill('A-255')
    const sourceImage = await left.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 16
      const context = canvas.getContext('2d')
      context.fillStyle = '#339988'
      context.fillRect(0, 0, 16, 16)
      return canvas.toDataURL('image/png').split(',')[1]
    })
    await left.getByLabel('Photo', { exact: true }).setInputFiles({
      name: 'fictional.png', mimeType: 'image/png', buffer: Buffer.from(sourceImage, 'base64'),
    })
    await saveFrom(left, left.getByRole('button', { name: 'Save profile' }))
    const privatePhoto = left.getByRole('dialog').locator('img[src^="blob:"]')
    await expect(privatePhoto).toBeVisible()
    await expect.poll(() => privatePhoto.evaluate(image => image.naturalWidth)).toBe(200)

    await expect(right.getByText('Updates are waiting.', { exact: false })).toBeVisible()
    await right.getByRole('button', { name: 'Save changes' }).click()
    await expect(right.getByRole('alert')).toContainText('Someone else saved changes')
    await expect(row.getByLabel(/Room \(include building\) row/)).toHaveValue('A-254')
    await right.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(right.getByRole('cell', { name:'A-255', exact:true })).toBeVisible()

    await left.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    await search.fill(`/add #name: ${otherName}`)
    await search.press('Enter')
    await saveFrom(left, left.getByRole('button', { name: 'Confirm creation' }))
    await expect(left.getByRole('dialog').getByRole('heading', { name: otherName, exact: true })).toBeVisible()
    await left.getByRole('button', { name: '＋ Connection' }).click()
    await left.getByRole('button', { name: 'Save connection' }).click()
    await expect(left.getByText('Saved.', { exact: true })).toBeVisible()

    const readSearch = readOnly.getByRole('textbox', { name: 'Search or command' })
    await readSearch.fill(name)
    await readOnly.getByRole('button', { name: 'Open full profile' }).click()
    await expect(readOnly.getByText('Fictional note for the browser test')).toBeVisible()
    await expect(readOnly.getByRole('dialog').locator('img[src^="blob:"]')).toBeVisible()
    await expect(readOnly.getByRole('button', { name: 'Edit profile' })).toHaveCount(0)
    await expect(readOnly.getByRole('button', { name: otherName, exact: true })).toBeVisible()
    await readOnly.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    await readOnly.getByRole('button', { name: 'Table', exact: true }).click()
    await expect(readOnly.getByRole('button', { name: 'Edit table' })).toHaveCount(0)
    await readOnly.reload()
    await expect(readOnly.getByRole('button', { name:'Cards', exact:true })).toBeVisible()
    await readOnly.getByRole('button', { name: 'Sign out' }).click()
    await expect(readOnly.getByRole('heading', { name: 'Sign in to Circle' })).toBeVisible()
  } finally {
    await Promise.all(contexts.map(context => context.close()))
    const removed = await db.query('delete from public.people where english_name in ($1,$2) returning photo_key', [name, otherName])
    const photos = removed.rows.flatMap(row => row.photo_key ? [row.photo_key] : [])
    if (photos.length) await admin.storage.from('circle-photos').remove(photos)
    await db.end()
    for (const account of [editor, second, viewer]) await admin.auth.admin.deleteUser(account.id)
  }
})
