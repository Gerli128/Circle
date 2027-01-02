import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { expect, test } from '@playwright/test'
import { adminClient, connect } from '../../scripts/operations.mjs'

const password = 'Fictional-Browser-Only-21!'

async function createAccount(admin, role, { status = 'active', confirmed = true, personalPassword = password } = {}) {
  const email = `browser-${role ?? 'pending'}-${randomUUID()}@example.com`
  const created = await admin.auth.admin.createUser({ email, password: personalPassword, email_confirm: confirmed })
  expect(created.error).toBeNull()
  if (role) {
    const assigned = await admin.from('circle_members').insert({ user_id: created.data.user.id, role, status })
    expect(assigned.error).toBeNull()
  }
  return { id: created.data.user.id, email }
}

async function login(page, email, daily) {
  await page.goto(daily?.origin ?? '/')
  if (daily) {
    await page.getByLabel('Username', { exact: true }).fill(daily.username)
    await page.getByLabel('Personal password', { exact: true }).fill(daily.personalPassword)
    await page.getByLabel('Today’s shared password', { exact: true }).fill(daily.sharedPassword)
  } else {
    await page.getByRole('textbox', { name: 'Email' }).fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
  }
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
  return (await response.json()).accessToken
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
    await right.locator('[data-view=Network]').click()
    await right.getByLabel('Network view').selectOption('full')
    await expect(right.locator('.graph-info')).toContainText('No connections recorded')
    await left.getByRole('button', { name: '＋ Connection' }).click()
    await left.locator('#connection [value=Friend]').check()
    await left.getByRole('button', { name: 'Save connection' }).click()
    await expect(left.getByText('Saved.', { exact: true })).toBeVisible()

    await expect(right.locator('.graph-info')).toContainText('1 connection')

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
    await search.fill(otherName)
    await left.getByRole('button', { name: 'Open full profile' }).click()
    await left.locator('dialog [data-action=edge]').click()
    await left.locator('#connection [value=Family]').check()
    await left.locator('#connection [value=Friend]').uncheck()
    await saveFrom(left, left.getByRole('button', {name:'Save connection'}))
    await right.click('#filters')
    await right.locator('.graph-panel [value=Family]').check()
    await expect(right.locator('.graph-info')).toContainText('1 connection')
    await left.getByRole('button', { name: 'Open full profile' }).click()
    await left.getByRole('button', {name:'Family'}).click()
    left.once('dialog', dialog=>dialog.accept())
    await saveFrom(left, left.locator('#del'))
    await expect(right.locator('.graph-info')).toContainText('No connections recorded')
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
// Reuse the real login, RPC and account helpers above. Never run against hosted services.
async function disposable(browser, run) {
  for (const key of [
    'CIRCLE_ORIGIN',
    'VITE_SUPABASE_URL',
    'CIRCLE_DATABASE_URL',
  ]) {
    expect(['127.0.0.1', 'localhost', '[::1]']).toContain(
      new URL(process.env[key]).hostname,
    )
  }
  const admin = adminClient()
  const db = await connect()
  const accounts = [],
    pages = []
  const marker = randomUUID().slice(0, 8)
  const ids = ['001', '002', '003'].map((prefix) => prefix + marker)
  async function provision(role, options) {
    const account = await createAccount(admin, role, options)
    accounts.push(account)
    return account
  }
  async function member(role) {
    const account = await provision(role)
    const page = await browser.newPage()
    pages.push(page)
    await login(page, account.email)
    return page
  }
  async function photos() {
    return (
      await db.query(
        "select name from storage.objects where bucket_id='circle-photos' and split_part(name,'/',1)=any($1::text[]) order by name",
        [accounts.map((a) => a.id)],
      )
    ).rows.map((row) => row.name)
  }
  try {
    await run({ member, provision, ids, marker, db, photos, accounts })
  } finally {
    await Promise.all(pages.map((page) => page.close()))
    try {
      await db.query(
        'delete from public.people where student_id=any($1::text[])',
        [ids],
      )
      const paths = await photos()
      if (paths.length)
        expect(
          (await admin.storage.from('circle-photos').remove(paths)).error,
        ).toBeNull()
    } finally {
      await db.end()
      for (const account of accounts)
        expect((await admin.auth.admin.deleteUser(account.id)).error).toBeNull()
    }
  }
}

const button = (page, name) => page.getByRole('button', { name, exact: true })
async function command(page, value) {
  const search = page.getByLabel('Search or command')
  await search.fill(value)
  await search.press('Enter')
  await saveFrom(page, page.locator('#confirmCommand'))
  await expect(page.locator('dialog h2').first()).toBeVisible()
  await expect(page.locator('#confirmCommand')).toHaveCount(0)
  await button(page, 'Close').click()
}
async function openById(page, id) {
  await page.getByLabel('Search or command').fill(id)
  await page.getByRole('button', { name: 'Open full profile' }).click()
  await expect(page.locator('dialog')).toContainText(id)
}
async function preview(page, color) {
  await button(page, 'Edit profile').click()
  const data = await page.evaluate((fill) => {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    context.fillStyle = fill
    context.fillRect(0, 0, 300, 150)
    return canvas.toDataURL().split(',')[1]
  }, color)
  await page
    .locator('#pic')
    .setInputFiles({
      name: 'fixture.png',
      mimeType: 'image/png',
      buffer: Buffer.from(data, 'base64'),
    })
  await expect(page.locator('#preview canvas')).toHaveAttribute('width', '200')
}

test('private replacement rollback, author edits and administrator moderation', async ({
  browser,
}) => {
  test.setTimeout(120000)
  await disposable(browser, async ({ member, ids, db, photos, accounts }) => {
    const author = await member('editor')
    await command(author, `/add #name: Fixture Reed #id: ${ids[0]}`)
    await openById(author, ids[0])
    await preview(author, '#234567')
    await author.locator('[name=room]').fill('Lab 4')
    await saveFrom(author, button(author, 'Save profile'))
    await expect(author.locator('dialog img[src^="blob:"]')).toBeVisible()
    await expect(author.locator('dialog')).toContainText('Lab 4')
    const original = await photos()
    expect(original).toHaveLength(1)
    await button(author, 'Close').click()
    await command(author, `/update ${ids[0]} #notes: Fictional chess club`)
    await openById(author, ids[0])
    await button(author, 'Edit note').click()
    await author
      .getByLabel('Note', { exact: true })
      .fill('Fictional music club')
    await saveFrom(author, button(author, 'Save note'))
    await expect(author.locator('.directory-note')).toContainText(
      'Fictional music club',
    )
    const note = (
      await db.query(
        'select id,author_id from public.person_notes where author_id=$1',
        [accounts[0].id],
      )
    ).rows[0]
    expect(note.author_id).toBe(accounts[0].id)
    const other = await member('editor')
    await openById(other, ids[0])
    await expect(other.locator('.directory-note')).toContainText(
      'Fictional music club',
    )
    await expect(button(other, 'Edit note')).toHaveCount(0)
    await button(other, 'Close').click()
    await other.locator('#q').fill(`/update ${ids[0]} #delete note: ${note.id}`)
    await other.locator('#q').press('Enter')
    await expect(other.locator('#commandStatus')).toContainText('you can edit')
    await preview(author, '#992244')
    await command(other, `/update ${ids[0]} #room: Lab 5`)
    await expect(author.locator('.sync-line')).toContainText(
      'Updates are waiting',
      { timeout: 20000 },
    )
    const [rejection] = await Promise.all([
      author.waitForResponse((response) =>
        response.url().endsWith('/api/rpc/circle_apply'),
      ),
      button(author, 'Save profile').click(),
    ])
    expect(rejection.status()).toBe(409)
    expect(await rejection.json()).toMatchObject({
      code: 'PT409',
      cleanupPending: false,
    })
    await expect(author.locator('dialog [role=alert]')).toContainText(
      'Someone else saved changes',
    )
    await expect(author.locator('#preview canvas')).toBeVisible()
    expect(await photos()).toEqual(original)
    expect(
      (
        await db.query(
          'select photo_key,room from public.people where student_id=$1',
          [ids[0]],
        )
      ).rows,
    ).toEqual([{ photo_key: original[0], room: 'Lab 5' }])
    const moderator = await member('administrator')
    await openById(moderator, ids[0])
    await expect(moderator.locator('dialog img[src^="blob:"]')).toBeVisible()
    await button(moderator, 'Edit note').click()
    moderator.once('dialog', (dialog) => dialog.accept())
    await saveFrom(moderator, button(moderator, 'Delete note'))
    await expect(moderator.locator('#noteForm')).toHaveCount(0)
    expect(
      (
        await db.query('select id from public.person_notes where id=$1', [
          note.id,
        ])
      ).rowCount,
    ).toBe(0)
  })
})

test('exact comparison and filtered spreadsheet transactions across two sessions', async ({
  browser,
}) => {
  test.setTimeout(120000)
  await disposable(browser, async ({ member, ids, db, marker }) => {
    const page = await member('editor')
    const name = 'Fictional Echo ' + marker
    await command(
      page,
      `/add #name: ${name} #id: ${ids[0]} #country: Japan #room: 200`,
    )
    await command(
      page,
      `/add #name: ${name} #id: ${ids[1]} #country: Japan #room: 100`,
    )
    await command(
      page,
      `/add #name: Fictional Zed #id: ${ids[2]} #country: Chile`,
    )
    const search = page.locator('#q')
    await search.fill(`compare ${name}, ${ids[2]}`)
    await expect(page.locator('#results')).toContainText('unique full name')
    await search.fill('compare ' + ids.slice(0, 2).join(', '))
    await expect(page.locator('.compare-card')).toHaveCount(2)
    await expect(
      page.locator('.compare-card').first().locator('.differs'),
    ).toContainText([ids[0], '200'])
    await search.fill('compare ' + ids.join(', '))
    await expect(page.locator('.compare-card')).toHaveCount(3)
    const missing = page
      .locator('.compare-card')
      .last()
      .locator('.compare-field')
      .filter({ hasText: 'Room' })
    await expect(missing).toContainText('—')
    await expect(missing).not.toHaveClass(/differs/)
    await button(page, 'Table').click()
    await page.locator('summary').click()
    await page.getByLabel('Country', { exact: true }).selectOption('Japan')
    await page.locator('summary').click()
    await page.locator('th[data-id=room]').click()
    await expect(page.locator('tr').nth(1)).toContainText(ids[1])
    await button(page, 'Edit table').click()
    const cell = page.getByLabel('Student ID row 1', { exact: true })
    await cell.evaluate((el, id) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData(
        'text/plain',
        [id + '\tJapan\t2026', id + '\tJapan\t2025'].join('\r\n'),
      )
      el.dispatchEvent(
        new ClipboardEvent('paste', {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      )
    }, ids[2])
    await button(page, 'Save changes').click()
    await expect(page.locator('#rowErrors')).toContainText('Row 1')
    await expect(page.locator('#rowErrors')).toContainText('Row 2')
    await cell.fill(ids[1])
    await page.getByLabel('Student ID row 2', { exact: true }).fill(ids[0])
    await page.getByLabel('Major row 1', { exact: true }).fill('Physics')
    await saveFrom(page, button(page, 'Save changes'))
    await expect(button(page, 'Edit table')).toBeVisible()
    const rows = async () =>
      (
        await db.query(
          'select student_id,school_year,major,country from public.people where student_id=any($1::text[]) order by student_id',
          [ids],
        )
      ).rows
    expect(await rows()).toEqual([
      {
        student_id: ids[0],
        school_year: '2025',
        major: null,
        country: 'Japan',
      },
      {
        student_id: ids[1],
        school_year: '2026',
        major: 'Physics',
        country: 'Japan',
      },
      { student_id: ids[2], school_year: null, major: null, country: 'Chile' },
    ])
    await button(page, 'Edit table').click()
    const major = page.getByLabel('Major row 1', { exact: true })
    await major.fill('Fictional chemistry')
    const second = await member('editor')
    await command(second, `/update ${ids[2]} #major: Literature`)
    await button(page, 'Save changes').click()
    await expect(page.locator('.sync-line')).toContainText('Saved.')
    await expect(button(page, 'Edit table')).toBeVisible()
    expect((await rows()).map((row) => row.major)).toEqual([
      null,
      'Fictional chemistry',
      'Literature',
    ])
  })
})

test('aliases, multiple labels and overlapping manual groups persist between signed-in browsers', async ({ browser }) => {
  await disposable(browser, async ({ member, ids, marker, db }) => {
    const editor = await member('editor')
    const second = await member('editor')
    await second.setViewportSize({ width: 390, height: 820 })
    const firstName = 'Fictional Alex ' + marker
    const secondName = 'Fictional Sam ' + marker
    const nickname = 'Lex ' + marker
    const groupName = 'Board games ' + marker
    const alternateGroup = 'Bike club ' + marker
    try {
      await command(editor, `/add #name: ${firstName} #id: ${ids[0]} #nicknames: ${nickname} #room: A-253 #country: Japan #year: 2025`)
      await command(editor, `/add #name: ${secondName} #id: ${ids[1]} #room: A-253`)
      await command(editor, `/update ${nickname} #relationship: ${ids[1]} #labels: Friend, Roommate #note: Fictional observation`)
      const search = second.getByLabel('Search or command')
      await search.fill(nickname)
      await expect(second.getByRole('button', { name: 'Open full profile' })).toBeVisible({ timeout: 20000 })
      await search.fill(`Who is ${nickname} roommates with?`)
      await expect(second.locator('.result-row')).toContainText(secondName)
      await search.fill(`Show ${nickname}'s friends`)
      await expect(second.locator('.result-row')).toContainText(secondName)

      await button(editor, 'Network').click()
      for (const [name, chosen] of [[groupName, [firstName, secondName]], [alternateGroup, [firstName]]]) {
        await button(editor, '＋ Group').click()
        await editor.getByLabel('Group name').fill(name)
        for (const person of chosen) await editor.getByLabel(new RegExp(person)).check()
        await saveFrom(editor, button(editor, 'Save group'))
      }
      await button(second, 'Network').click()
      await second.getByLabel('Network view').selectOption('group')
      const groupSelect = second.getByLabel('Choose group')
      await expect(groupSelect.locator('option')).toContainText([alternateGroup + ' · Manual', groupName + ' · Manual'], { timeout: 20000 })
      await groupSelect.selectOption({ label: groupName + ' · Manual' })
      await expect(second.locator('.graph-info [role=status]')).toContainText('2 people')
      await expect(second.locator('.network-map').getByRole('button', { name: firstName })).toBeVisible()
      expect(await second.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
      await button(second, 'Edit group').click()
      const updatedName = 'Games and chess ' + marker
      await second.getByLabel('Group name').fill(updatedName)
      await saveFrom(second, button(second, 'Save group'))
      await expect(editor.getByLabel('Choose group').locator('option', { hasText: updatedName })).toHaveCount(1, { timeout: 20000 })

      await button(second, 'Cards').click()
      await openById(second, ids[0])
      await expect(second.locator('dialog')).toContainText('Fictional observation')
      await expect(second.locator('dialog')).toContainText('Friend, Roommate')
      await button(second, 'Edit profile').click()
      await second.getByLabel('Nicknames').fill(nickname + ', Other Alias')
      await saveFrom(second, button(second, 'Save profile'))
    } finally {
      await db.query('delete from public.circle_groups where name like $1', ['%' + marker])
    }
  })
})

const dailyLoginAccounts = page => page.getByRole('region', { name: 'Daily Login Accounts' })
const rosterRow = (roster, account) => roster.getByRole('form', { name: account.email, exact: true })

async function submitUsername(row, name, username) {
  await row.getByLabel('Username', { exact: true }).fill(username)
  await button(row, name).click()
}

test('administrators can approve membership, then add, rename and remove a username separately', async ({ browser }) => {
  await disposable(browser, async ({ member, provision, db, marker }) => {
    const page = await member('administrator')
    const existing = await provision('viewer')
    const pending = await provision(null)
    await db.query('insert into circle_private.daily_login_accounts (user_id, username) values ($1, $2)',
      [existing.id, 'li-jc26'])

    await button(page, 'Accounts').click()
    const roster = dailyLoginAccounts(page)
    const row = rosterRow(roster, pending)
    await expect(rosterRow(roster, existing)).toContainText('Username: li-jc26')
    await expect(row).toHaveCount(0)

    const membership = page.locator('form.account-row').filter({
      has: page.getByText(pending.email, { exact: true }),
    }).filter({ has: button(page, 'Save account') })
    await membership.getByLabel('Status').selectOption('active')
    await button(membership, 'Save account').click()
    await expect(row).toContainText('No username assigned')

    const username = 'fictional-' + marker
    await submitUsername(row, 'Add username', username)
    await expect(row).toContainText('Username: ' + username)
    await page.reload()
    await button(page, 'Accounts').click()
    await expect(row).toContainText('Username: ' + username)

    const renamed = username + '-new'
    await submitUsername(row, 'Rename username', renamed)
    await expect(row).toContainText('Username: ' + renamed)
    page.once('dialog', dialog => dialog.accept())
    await button(row, 'Remove username').click()
    await expect(row).toContainText('No username assigned')
    await expect(rosterRow(roster, existing)).toContainText('Username: li-jc26')
    const remaining = await db.query(`select m.role, m.status, a.username
      from public.circle_members m left join circle_private.daily_login_accounts a using (user_id)
      where m.user_id=$1`, [pending.id])
    expect(remaining.rows).toEqual([{ role: 'viewer', status: 'active', username: null }])
  })
})

test('username management explains duplicate and invalid names and excludes ineligible members from assignment', async ({ browser }) => {
  await disposable(browser, async ({ member, provision, db, marker }) => {
    const page = await member('administrator')
    const existing = await provision('viewer')
    const candidate = await provision('viewer')
    const disabled = await provision('viewer', { status: 'disabled' })
    const unconfirmed = await provision('viewer', { confirmed: false })
    // Set the timestamp explicitly for fixtures running with local email auto-confirmation.
    await db.query('update auth.users set email_confirmed_at = null where id=$1', [unconfirmed.id])
    const username = 'reserved-' + marker
    await db.query('insert into circle_private.daily_login_accounts (user_id, username) values ($1, $2), ($3, $4)',
      [existing.id, username, disabled.id, 'disabled-' + marker])

    await button(page, 'Accounts').click()
    const roster = dailyLoginAccounts(page)
    const row = rosterRow(roster, candidate)
    await submitUsername(row, 'Add username', 'Bad Username!')
    await expect(roster.getByRole('status')).toContainText('Enter 3–32 lowercase')
    await expect(row).toContainText('No username assigned')

    await submitUsername(row, 'Add username', username)
    await expect(roster.getByRole('status')).toHaveText('That username is already in use.')
    await expect(row).toContainText('No username assigned')
    await expect(rosterRow(roster, existing)).toContainText('Username: ' + username)

    const disabledRow = rosterRow(roster, disabled)
    await expect(disabledRow).toContainText('Membership disabled')
    await expect(disabledRow).toContainText('Username: disabled-' + marker)
    await expect(disabledRow.getByRole('textbox')).toHaveCount(0)
    await expect(button(disabledRow, 'Rename username')).toHaveCount(0)
    page.once('dialog', dialog => dialog.accept())
    await button(disabledRow, 'Remove username').click()
    await expect(disabledRow).toContainText('No username assigned')
    await expect(button(disabledRow, 'Add username')).toHaveCount(0)

    const unconfirmedRow = rosterRow(roster, unconfirmed)
    await expect(unconfirmedRow).toContainText('Email unconfirmed')
    await expect(unconfirmedRow.getByRole('textbox')).toHaveCount(0)
    await expect(button(unconfirmedRow, 'Add username')).toHaveCount(0)
  })
})

test('non-administrators cannot access the roster or change mappings', async ({ browser, page }) => {
  await disposable(browser, async ({ provision, db, marker }) => {
    const editor = await provision('editor')
    const viewer = await provision('viewer')
    const username = 'protected-' + marker
    await db.query('insert into circle_private.daily_login_accounts (user_id, username) values ($1, $2)',
      [viewer.id, username])
    const accessToken = await login(page, editor.email)
    await expect(button(page, 'Accounts')).toHaveCount(0)
    await expect(dailyLoginAccounts(page)).toHaveCount(0)

    const rpcUrl = process.env.VITE_SUPABASE_URL + '/rest/v1/rpc/'
    const headers = {
      apikey: process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      Authorization: 'Bearer ' + accessToken,
    }
    const read = await page.request.post(rpcUrl + 'circle_daily_login_roster', { headers, data: {} })
    expect(read.status()).toBe(403)
    expect((await read.json()).code).toBe('PT403')
    const write = await page.request.post(rpcUrl + 'circle_manage_daily_login_account', {
      headers, data: { target_user: viewer.id, new_username: null },
    })
    expect(write.status()).toBe(403)
    expect((await write.json()).code).toBe('PT403')
    const preserved = await db.query('select username from circle_private.daily_login_accounts where user_id=$1',
      [viewer.id])
    expect(preserved.rows).toEqual([{ username }])
  })
})

test('daily-login profile saves retry unrelated changes and preserve real conflicts', async ({ browser }) => {
  test.setTimeout(120000)
  await disposable(browser, async ({ provision, db, ids, marker }) => {
    const modes = await db.query('select enabled from circle_private.daily_login_settings where singleton')
    expect(modes.rows).toEqual([{ enabled: false }])
    const verifier = await db.query("select pg_get_functiondef('circle_private.verify_daily_password(text,date)'::regprocedure) as definition")
    const portProbe = createServer().listen(0, '127.0.0.1')
    await once(portProbe, 'listening')
    const port = portProbe.address().port
    await new Promise((resolve, reject) => portProbe.close(error => error ? reject(error) : resolve()))
    const origin = `http://127.0.0.1:${port}`
    const child = spawn(process.execPath, ['scripts/dev.mjs'], {
      env: { ...process.env, CIRCLE_ORIGIN: origin, CIRCLE_HOST: '127.0.0.1', PORT: String(port), VITE_CIRCLE_DAILY_LOGIN: 'true' },
      stdio: 'ignore',
    })
    const stopped = once(child, 'exit')
    const contexts = []
    const sharedPassword = 'Fictional-Browser-Phase4-Gate!'
    try {
      await expect.poll(async () => (await fetch(origin).catch(() => null))?.status, { timeout: 15000 }).toBe(200)
      await db.query(`create or replace function circle_private.verify_daily_password(password text, shanghai_day date)
        returns boolean language sql stable set search_path = '' as $$
        select password = 'Fictional-Browser-Phase4-Gate!' and shanghai_day = (now() at time zone 'Asia/Shanghai')::date $$`)
      await db.query('update circle_private.daily_login_settings set enabled=true where singleton')
      const signedIn = {}
      for (const role of ['administrator', 'editor', 'viewer']) {
        const username = `phase4-${role}-${marker}`
        const personalPassword = `Fictional-Phase4-${role}-${marker}!`
        const account = await provision(role, { personalPassword })
        await db.query('insert into circle_private.daily_login_accounts (user_id, username) values ($1,$2)', [account.id, username])
        const context = await browser.newContext()
        contexts.push(context)
        const page = await context.newPage()
        const revisions = new Set()
        if (role === 'editor') await page.addInitScript(() => {
          window.WebSocket = class extends WebSocket {
            constructor(...args) {
              super(...args)
              this.addEventListener('message', event => {
                if (typeof event.data === 'string' && event.data.includes('postgres_changes') &&
                    event.data.includes('circle_revision')) {
                  window.replayRevision = () => this.dispatchEvent(new MessageEvent('message', { data: event.data }))
                }
              })
            }
          }
        })
        page.on('websocket', socket => {
          if (!socket.url().includes('/realtime/')) return
          socket.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string') return
            const frame = JSON.parse(payload)
            const event = Array.isArray(frame) ? frame[3] : frame.event
            const data = (Array.isArray(frame) ? frame[4] : frame.payload)?.data
            if (event === 'postgres_changes' && data?.table === 'circle_revision' && data.record)
              revisions.add(String(data.record.revision))
          })
        })
        const token = await login(page, account.email, { origin, username, personalPassword, sharedPassword })
        signedIn[role] = { page, token, revisions, credentials: { origin, username, personalPassword, sharedPassword } }
      }
      const { administrator, editor, viewer } = signedIn
      const adminPage = administrator.page
      const editPage = editor.page
      const viewPage = viewer.page
      expect(await button(editPage, 'Accounts').count()).toBe(0)
      expect(await button(viewPage, 'Accounts').count()).toBe(0)
      await expect(button(adminPage, 'Accounts')).toBeVisible()

      await command(adminPage, `/add #name: Fictional Cedar ${marker} #id: ${ids[0]} #room: Start #phone: 000-000-0000`)
      await command(adminPage, `/add #name: Fictional Birch ${marker} #id: ${ids[1]} #room: Start`)
      await openById(editPage, ids[0])
      await expect(editPage.getByRole('dialog')).not.toContainText('000-000-0000')
      await button(editPage, 'Edit profile').click()
      await expect(editPage.locator('[name=phone], #del')).toHaveCount(0)
      await editPage.locator('[name=room]').fill('Editor room')
      await command(adminPage, `/update ${ids[1]} #room: Administrator room`)
      let revision = (await db.query('select revision::text from public.circle_revision')).rows[0].revision
      await expect.poll(() => editor.revisions.has(revision), { timeout: 12000 }).toBe(true)
      await expect(editPage.locator('.sync-line')).toContainText('Updates are waiting')

      const responses = []
      editPage.on('response', response => {
        if (response.url().endsWith('/rest/v1/rpc/circle_apply')) responses.push(response.status())
      })
      await button(editPage, 'Save profile').click()
      await expect(editPage.getByRole('dialog')).toContainText('Editor room')
      expect(responses).toEqual([409, 200])
      revision = (await db.query('select revision::text from public.circle_revision')).rows[0].revision
      await expect.poll(() => administrator.revisions.has(revision), { timeout: 12000 }).toBe(true)
      await openById(adminPage, ids[0])
      await expect(adminPage.getByRole('dialog')).toContainText('Editor room')
      await expect(adminPage.getByRole('dialog')).toContainText('000-000-0000')
      await button(adminPage, 'Close').click()

      await button(editPage, 'Edit profile').click()
      await editPage.locator('[name=room]').fill('Unsaved draft')
      await command(adminPage, `/update ${ids[0]} #room: Winning room`)
      await expect(editPage.locator('.sync-line')).toContainText('Updates are waiting')
      await button(editPage, 'Save profile').click()
      await expect(editPage.locator('dialog [role=alert]')).toContainText('Someone else saved changes')
      await expect(editPage.locator('[name=room]')).toHaveValue('Unsaved draft')
      expect(responses).toEqual([409, 200, 409])
      await button(editPage, 'Close').click()
      await openById(editPage, ids[0])
      await expect(editPage.getByRole('dialog')).toContainText('Winning room')

      await openById(viewPage, ids[0])
      await expect(viewPage.getByRole('dialog')).toContainText('Winning room')
      await expect(viewPage.getByRole('dialog')).not.toContainText('000-000-0000')
      await expect(button(viewPage, 'Edit profile')).toHaveCount(0)
      const target = await db.query('select id from public.people where student_id=$1', [ids[0]])
      const current = await db.query('select revision::text from public.circle_revision')
      const protectedAttempt = await viewPage.request.post(process.env.VITE_SUPABASE_URL + '/rest/v1/rpc/circle_apply', {
        headers: { apikey: process.env.VITE_SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + viewer.token },
        data: { expected_revision: current.rows[0].revision, changes: {
          people: [{ id: target.rows[0].id, operation: 'upsert', english_name: 'Unauthorized', room: 'Denied' }],
        } },
      })
      expect(protectedAttempt.status()).toBe(403)
      expect((await protectedAttempt.json()).code).toBe('PT403')
      expect((await db.query('select room from public.people where id=$1', [target.rows[0].id])).rows)
        .toEqual([{ room: 'Winning room' }])

      // Age only this device. Replaying a captured Realtime frame after
      // unmount must neither restore the profile nor start another read.
      const sid = JSON.parse(Buffer.from(editor.token.split('.')[1], 'base64url')).session_id
      await db.query(`insert into circle_private.session_activity values
        ($1,now()-interval '301 seconds',now()-interval '301 seconds')
        on conflict (session_id) do update set last_input=excluded.last_input`, [sid])
      await editPage.evaluate(() => {
        window.dispatchEvent(new Event('pagehide'))
        window.dispatchEvent(new Event('pageshow'))
      })
      await expect(editPage.getByLabel('Personal password')).toBeVisible()
      let reads = 0
      editPage.on('request', request => { if (request.url().endsWith('/circle_snapshot')) reads++ })
      await editPage.evaluate(() => window.replayRevision())
      await expect(editPage.locator('dialog,#app')).toHaveCount(0)
      await expect(editPage.getByLabel('Today’s shared password')).toBeVisible()
      expect(reads).toBe(0)
      await expect(button(adminPage, 'Accounts')).toBeVisible()
      await expect(viewPage.getByRole('dialog')).toContainText('Winning room')
      await login(editPage, null, editor.credentials)
    } finally {
      await Promise.all(contexts.map(context => context.close()))
      child.kill()
      await stopped
      await db.query('update circle_private.daily_login_settings set enabled=false where singleton')
      await db.query(verifier.rows[0].definition)
    }
  })
})

test('five real minutes of polling and passive movement expire the browser and JWT', async ({ page }) => {
  test.setTimeout(350000)
  for (const raw of [process.env.CIRCLE_ORIGIN, process.env.VITE_SUPABASE_URL])
    expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(raw).hostname)
  const editor = await createAccount(adminClient(), 'editor')
  let started
  page.on('request', request => {
    if (request.url().endsWith('/api/session') && request.postDataJSON()?.action === 'login') started = Date.now()
  })
  await login(page, editor.email)
  let rotation
  page.on('response', response => {
    if (response.url().endsWith('/api/session') && response.request().postDataJSON()?.action === 'refresh' && response.ok())
      rotation = response.json()
  })
  const cards = page.getByRole('button', { name: 'Cards', exact: true })
  for (let i = 1; i <= 5; i++) {
    await page.waitForTimeout(started + i * 59000 - Date.now())
    await page.mouse.move(50 + i, 40)
    await expect(cards).toBeVisible()
  }
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 12000 })
  const elapsed = Date.now() - started
  console.log('Real idle logout observed after %d ms from login request', elapsed)
  expect(elapsed).toBeGreaterThanOrEqual(299000)
  expect(elapsed).toBeLessThan(306000)
  await expect(cards).toHaveCount(0)
  await page.waitForTimeout(1500)
  // The local Auth JWT also expires at five minutes. Challenge RLS with
  // the still-valid automatically refreshed JWT, not the original token.
  expect(rotation).toBeTruthy()
  const { accessToken: token, expiresAt } = await rotation
  expect(expiresAt * 1000).toBeGreaterThan(Date.now())
  const denied = await page.request.post(process.env.VITE_SUPABASE_URL + '/rest/v1/rpc/circle_snapshot', {
    headers: { apikey: process.env.VITE_SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + token }, data: {},
  })
  expect(denied.status()).toBe(403)
  await page.reload()
  await expect(page.getByLabel('Email')).toBeVisible()
  await login(page, editor.email)
})

test('shared columns, keyboard commit, profile visibility and multi-row trash round trip', async ({
  browser,
}) => {
  test.setTimeout(90000)
  await disposable(browser, async ({ member, ids, marker, db }) => {
    const page = await member('administrator')
    const name = 'Score ' + marker
    await command(page, `/add #name: Fictional ${ids[0]} #id: ${ids[0]}`)
    await button(page, 'Table').click()
    await button(page, 'Edit table').click()
    await button(page, '＋ Row').click()
    await page.getByLabel('Name row 2', { exact: true }).fill('Fictional ' + ids[1])
    await page.getByLabel('Student ID row 2', { exact: true }).fill(ids[1])
    await saveFrom(page, button(page, 'Save changes'))
    await expect(page.getByRole('cell', { name: ids[1], exact: true })).toBeVisible()
    await button(page, 'Columns').click()
    await page.getByLabel('Column name').fill(name)
    await page.getByLabel('Field type').selectOption('number')
    await saveFrom(page, button(page, 'Add column'))
    await expect(page.locator('th', { hasText: name })).toBeVisible()
    await button(page, 'Edit table').click()
    const score = page.getByLabel(name + ' row 1', { exact: true })
    await score.fill('bad')
    await score.press('Enter')
    await expect(page.locator('#rowErrors')).toContainText('12 digits')
    await score.fill('12.25')
    await score.press('Enter')
    await expect(page.getByLabel(name + ' row 2', { exact: true })).toBeFocused()
    await expect(score).toHaveValue('12.25')
    const result = await db.query('select custom from public.people where student_id=$1', [ids[0]])
    expect(Object.values(result.rows[0].custom)).toContain('12.25')
    await button(page, 'Cancel').click()
    await page.getByRole('cell', { name: ids[0], exact: true }).click()
    await expect(page.locator('dialog')).toContainText('12.25')
    await button(page, 'Edit profile').click()
    await expect(page.getByLabel(name, { exact: true })).toHaveValue('12.25')
    await button(page, 'Close').click()
    for (const n of [1, 2]) await page.getByLabel('Select row ' + n, { exact: true }).check()
    page.once('dialog', (d) => d.accept())
    await saveFrom(page, button(page, 'Delete selected'))
    await expect(page.locator('tbody tr')).toHaveCount(0)
    await button(page, 'Trash (2)').click()
    await saveFrom(
      page,
      page.locator('dialog .row', { hasText: ids[0] }).getByRole('button', { name: 'Restore' }),
    )
    await expect(page.getByRole('cell', { name: '12.25' })).toBeVisible()
    await button(page, 'Columns').click()
    page.once('dialog', (d) => d.accept('Updated ' + marker))
    await saveFrom(page, page.locator('.column-list .row', { hasText: name }).getByText('Rename'))
    await expect(page.locator('th', { hasText: 'Updated ' + marker })).toBeVisible()
    await button(page, 'Columns').click()
    page.once('dialog', (d) => d.accept())
    await saveFrom(
      page,
      page.locator('.column-list .row', { hasText: 'Updated ' + marker }).getByText('Delete'),
    )
    await expect(page.locator('th', { hasText: 'Updated ' + marker })).toHaveCount(0)
  })
})

test('chat moves a profile to Trash and restores the same student ID', async ({browser}) => {
  await disposable(browser, async ({member,ids}) => {
    const page = await member('administrator')
    await command(page, '/add #name: Fictional ' + ids[0] + ' #id: ' + ids[0])
    const q = page.getByLabel('Search or command')
    for (const action of ['delete','restore']) {
      await q.fill('/' + action + ' ' + ids[0])
      await q.press('Enter')
      await expect(page.locator('dialog li')).toContainText(ids[0])
      await saveFrom(page,page.locator('#confirmDisposition'))
      await expect(page.locator('dialog')).not.toBeVisible()
      await q.fill('/view ' + ids[0])
      await expect(page.locator('#results')).toContainText(action === 'delete' ? 'No matching profiles' : 'Fictional')
      await button(page, 'Network').click()
      await page.getByLabel('Find a person').fill(ids[0])
      await expect(page.locator('.people-list')).toContainText(action === 'delete' ? 'No matches' : ids[0])
      await button(page, 'Cards').click()
    }
  })
})
