import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'

// Exercise the real DOM component offline. The existing stack suite verifies the RPC and RLS.
async function open(page, role = 'editor') {
  await page.route('http://localhost/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><link rel=stylesheet href="/circle.css">
  <div id=root><header><strong>◌ Circle</strong><span class=grow></span><button>Sign out</button></header><div class=sync-line>Live</div><main id=app></main><dialog></dialog></div>`,
      })
    return route.fulfill({
      path: resolve('web/src', path.slice(1)),
      contentType: path.endsWith('css') ? 'text/css' : 'text/javascript',
    })
  })
  await page.goto('http://localhost/')
  await page.evaluate(async (role) => {
    const { mountDirectory } = await import('/directory.mjs')
    window.calls = []
    const snapshot = {
      revision: '1',
      relationships: [],
      people: [
        {
          id: 'a',
          english_name: 'Alex',
          student_id: '001',
          room: 'A-253',
          country: 'Japan',
          school_year: '2026',
          academic_track: 'EE',
          class_name: 'K1',
          birthday_month: 11,
          birthday_day: 5,
        },
        {
          id: 'b',
          english_name: 'Alex',
          student_id: '002',
          room: '123',
          country: 'Japan',
          school_year: '2025',
        },
        {
          id: 'c',
          english_name: 'Rin Park',
          student_id: '003',
          room: 'A-253',
          gender: 'Female',
          major: 'Mechanical Engineering',
        },
      ],
      notes: [
        {
          id: 'first',
          author_id: 'other',
          person_id: 'a',
          note_text: 'Chess',
          created_at: '2026-01-01',
          updated_at: '2026-01-01',
        },
      ],
    }
    window.directory = mountDirectory({
      app: document.querySelector('main'),
      modal: document.querySelector('dialog'),
      role,
      userId: 'me',
      report: (message) =>
        (document.querySelector('.sync-line').textContent = message),
      apply: async (rev, changes, photo) => {
        if (photo) window.photoSize = (await createImageBitmap(photo)).width
        calls.push({ rev, changes })
        if (window.delayedSnapshot) return { revision: '3' }
        throw Error('Stale draft')
      },
    })
    window.fixtureSnapshot = snapshot
    directory.receive(snapshot)
  }, role)
  return page.locator('#q')
}

async function capture(page, name) {
  if (process.env.CIRCLE_SCREENSHOTS)
    await page.screenshot({
      path: resolve(process.env.CIRCLE_SCREENSHOTS, name + '.png'),
    })
}

for (const width of [390, 1280])
  test('field search and comparison at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const q = await open(page)
    await expect(page.locator('#results')).toBeEmpty()
    for (const query of ['???', 'zxqwxz']) {
      await q.fill(query)
      await expect(page.locator('#results')).toContainText('No recognized')
    }
    for (const query of [
      'Japan 2026',
      'room 253 Japan',
      'novemeber EE',
      'class K1',
      'birthday 11-05',
      'student id 001',
      'female mech eng',
      'track: EE',
    ]) {
      await q.fill(query)
      await expect(page.locator('.result-row')).toHaveCount(1)
    }
    await q.fill('Japan')
    await expect(page.locator('.result-row')).toHaveCount(2)
    await capture(page, 'cards-' + width)
    await q.fill('compare Alex, 003')
    await expect(page.locator('#results')).toContainText('unique')
    await q.fill('compare Rin, 001')
    await expect(page.locator('.compare-card')).toHaveCount(0)
    await q.fill('compare Rin Park, 001, 002')
    await expect(page.locator('.compare-card')).toHaveCount(3)
    await expect(page.locator('.differs').first()).toBeVisible()
    const box = await q.boundingBox()
    expect(box.y).toBeGreaterThan(680)
    expect(box.y + box.height).toBeLessThanOrEqual(800)
    await capture(page, 'compare-' + width)
    await page.getByText('Open profile').last().click()
    await expect(page.locator('dialog')).toContainText('002')
  })
test('Cards explain applied filters, open matching profiles and show comparisons', async ({ page }) => {
  const search = await open(page)
  await page.evaluate(() => {
    const [first, second, third] = fixtureSnapshot.people
    directory.receive({
      ...fixtureSnapshot, revision: '2',
      people: [
        { ...first, class_name: '51', gender: 'female', nicknames: ['Fictional Reef'] },
        { ...second, class_name: '51', gender: 'male', nicknames: ['Fictional Reef'] },
        { ...third, class_name: '61', country: 'Thailand' },
      ],
    })
  })
  const results = page.locator('#results')

  await search.fill('female AND class 51')
  await expect(results.getByText('1 person found')).toBeVisible()
  await results.getByRole('button', { name: 'Remove filter female' }).click()
  await expect(search).toHaveValue('class 51')
  await expect(results.getByText('2 people found')).toBeVisible()
  await results.getByRole('button', { name: /Alex.*2025/ }).click()
  await expect(page.getByRole('dialog')).toContainText('002')
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()

  await search.fill('Fictional Reef')
  await expect(results.getByText(/Several profiles match/)).toBeVisible()
  await expect(results.getByRole('button', { name: /001/ })).toBeVisible()
  await expect(results.getByRole('button', { name: /002/ })).toBeVisible()

  await search.fill('compare class 51 and class 61')
  const table = results.getByRole('table')
  await expect(table.getByRole('columnheader', { name: 'Class 51' })).toBeVisible()
  await expect(table.getByRole('row', { name: /Gender · female/ })).toContainText('1 (50.0%)')

  await search.fill('class 51 AND Thai')
  await expect(results.getByText(/No matching people/)).toBeVisible()
  await search.fill('where did people live last year')
  await expect(results.getByText(/could not interpret/)).toBeVisible()
})

test('unsafe commands cannot preview, ID disambiguates and note append stays separate', async ({
  page,
}) => {
  const q = await open(page)
  for (const value of [
    '/unknown #room: 2',
    '/update Alex #room: 2',
    '/update 001 #notes:',
    '/update 001 #phone: 1',
    '/update 001 #delete note: first',
    '/update 001 #x: y',
    '/update 001 #room: 2 #room: 3',
    '/add #name: A #birthday: 02-31',
    '/update 001 #room: 3 #',
    '/update 001 #room: 3 country: Japan',
    '/update 001 #id: 002 #room: 3',
  ]) {
    await q.fill(value)
    await q.press('Enter')
    await expect(page.locator('#commandStatus')).not.toBeEmpty()
    await expect(page.locator('dialog')).not.toBeVisible()
  }
  await q.fill('/update Alex #id: 001 #notes: Plays chess')
  await q.press('Enter')
  await expect(page.locator('dialog')).toContainText('Append note')
  expect(await page.evaluate(() => calls)).toEqual([])
  await page.locator('#confirmCommand').click()
  await expect(page.locator('dialog')).toContainText('Stale draft')
  const [call] = await page.evaluate(() => calls)
  expect(call.changes.people).toEqual([])
  expect(call.changes.notes[0]).toMatchObject({
    person_id: 'a',
    note_text: 'Plays chess',
  })
})
test('table filters, batch validation, cancellation and rejected save', async ({
  page,
}) => {
  await open(page)
  await page.getByText('Table', { exact: true }).click()
  await page.locator('summary').click()
  await page.getByLabel('Track').selectOption('EE')
  await expect(page.locator('#filterCount')).toHaveText('1')
  await page.getByText('Clear filters').click()
  await page.getByText('Edit table').click()
  await page.getByText('＋ Row').click()
  const cell = page.getByLabel('Student ID row 4')
  await cell.evaluate((el) => {
    // Firefox creates a separate DataTransfer for synthetic clipboard events.
    const event = new ClipboardEvent('paste', {
      clipboardData: new DataTransfer(), bubbles: true, cancelable: true,
    })
    event.clipboardData.setData('text/plain', '001\tJapan\r\n002\tBrazil\r\n')
    el.dispatchEvent(event)
  })
  await page.getByText('Save changes').click()
  await expect(page.locator('#rowErrors')).toContainText('Row 4')
  await expect(page.locator('#rowErrors')).toContainText('Row 5')
  expect(await page.evaluate(() => calls.length)).toBe(0)
  await capture(page, 'table')
  await cell.fill('004')
  await page.getByLabel('Student ID row 5').fill('005')
  await page.getByText('Save changes').click()
  await expect(page.locator('.sync-line')).toHaveText('Stale draft')
  await page.evaluate(() =>
    directory.receive({ ...window.fixtureSnapshot, revision: '2' }),
  )
  await expect(page.locator('.sync-line')).toHaveText('Stale draft')
  await expect(cell).toHaveValue('004')
  await page.getByText('Cancel').click()
  await expect(page.locator('tr')).toHaveCount(4)
})

test('an acknowledged save closes the draft while its snapshot is unavailable', async ({ page }) => {
  const q = await open(page)
  await page.evaluate(() => { window.delayedSnapshot = true })
  await q.fill('001')
  await page.getByText('Open full profile').click()
  await page.getByText('Edit profile').click()
  await page.locator('[name=room]').fill('Updated room')
  await page.getByText('Save profile').click()
  await expect(page.locator('dialog')).not.toBeVisible()
  await expect(page.locator('.sync-line')).toHaveText('Saved. Waiting to load the latest directory.')
  await expect(page.locator('main')).toHaveAttribute('inert', '')

  await page.evaluate(() => directory.receive({ ...fixtureSnapshot, revision: '2' }))
  await expect(page.locator('main')).toHaveAttribute('inert', '')
  await page.evaluate(() => {
    const [first, ...others] = fixtureSnapshot.people
    directory.receive({ ...fixtureSnapshot, revision: '3', people: [{ ...first, room: 'Updated room' }, ...others] })
  })
  await expect(page.locator('.sync-line')).toHaveText('Saved.')
  await expect(page.locator('main')).not.toHaveAttribute('inert', '')
  await page.getByText('Open full profile').click()
  await expect(page.locator('dialog')).toContainText('Updated room')
})
for (const role of ['administrator', 'editor', 'viewer'])
  test(role + ' profile controls', async ({ page }) => {
    const q = await open(page, role)
    await q.fill('001')
    await page.getByText('Open full profile').click()
    const dialog = page.locator('dialog')
    await expect(dialog).toContainText('Member other')
    if (role === 'editor') await capture(page, 'profile')
    await expect(dialog.getByText('Edit note')).toHaveCount(
      role === 'administrator' ? 1 : 0,
    )
    await expect(dialog.getByText('Phone')).toHaveCount(
      role === 'administrator' ? 1 : 0,
    )
    if (role === 'viewer') {
      await expect(dialog.getByText('Edit profile')).toHaveCount(0)
      return
    }
    await dialog.getByText('Edit profile').click()
    const png = await page.evaluate(
      () => document.createElement('canvas').toDataURL().split(',')[1],
    )
    await page.locator('#pic').setInputFiles({
      name: 'sample.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png, 'base64'),
    })
    await expect(dialog.locator('canvas')).toBeVisible()
    await dialog.getByText('Save profile').click()
    await expect(dialog).toContainText('Stale draft')
    expect(await page.evaluate(() => photoSize)).toBe(200)
  })
test('picker uses record IDs even for duplicate names and rejects repeats', async ({
  page,
}) => {
  const q = await open(page)
  await q.fill('/compare')
  await q.press('Enter')
  await page.getByLabel('Person 1').selectOption('a')
  await page.getByLabel('Person 2').selectOption('a')
  await expect(page.locator('#results')).toContainText(
    'Choose different people',
  )
  await page.getByLabel('Person 2').selectOption('b')
  await expect(page.locator('.compare-card')).toHaveCount(2)
  await capture(page, 'picker')
  await q.fill('roommates of Rin Park')
  await expect(page.locator('.result-row')).toHaveCount(1)
})
test('administrator can target a single note for replacement or deletion', async ({
  page,
}) => {
  const q = await open(page, 'administrator')
  for (const [command, operation] of [
    ['replace note: first Updated', 'upsert'],
    ['delete note: first', 'delete'],
  ]) {
    await q.fill('/update 001 #' + command)
    await q.press('Enter')
    await page.locator('#confirmCommand').click()
    await expect(page.locator('dialog')).toContainText('Stale draft')
    expect(await page.evaluate(() => calls.at(-1).changes.notes)).toEqual([
      operation === 'delete'
        ? { operation, id: 'first' }
        : { operation, id: 'first', note_text: 'Updated', person_id: 'a' },
    ])
    await page.getByLabel('Close').click()
  }
})
test('filtered edits preserve hidden people and check their student IDs', async ({
  page,
}) => {
  await open(page)
  await page.getByText('Table', { exact: true }).click()
  await page.locator('summary').click()
  await page.getByLabel('Track').selectOption('EE')
  await page.locator('summary').click()
  await page.getByText('Edit table').click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  const sid = page.getByLabel('Student ID row 1')
  await sid.fill('002')
  await page.getByText('Save changes').click()
  await expect(page.locator('#rowErrors')).toContainText('another profile')
  await sid.fill('004')
  await page.getByText('Save changes').click()
  const calls = await page.evaluate(() => window.calls)
  expect(calls).toHaveLength(1)
  expect(calls[0].changes.people).toHaveLength(1)
  expect(calls[0].changes.people[0]).toMatchObject({
    id: 'a',
    student_id: '004',
    operation: 'upsert',
  })
})

test('mixed queries respect punctuation and case in exact student IDs', async ({
  page,
}) => {
  const q = await open(page)
  await page.evaluate(() =>
    directory.receive({
      revision: '2',
      notes: [],
      relationships: [],
      people: [
        {
          id: 'a',
          english_name: 'Ara',
          student_id: 'ID-00A',
          country: 'Japan',
        },
        {
          id: 'b',
          english_name: 'Bea',
          student_id: 'ID-00a',
          country: 'Japan',
        },
      ],
    }),
  )
  await q.fill('Japan ID-00A')
  await expect(page.locator('.result-row')).toHaveCount(1)
  await expect(page.locator('.result-row')).toContainText('Ara')
  await q.fill('compare ID-00A, ID-00a')
  await expect(page.locator('.compare-card')).toHaveCount(2)
})

test('one draft spans pages, keyboard boundaries and hidden duplicate IDs', async ({
  page,
}) => {
  await open(page)
  await page.evaluate(() =>
    directory.receive({
      revision: '2',
      relationships: [],
      notes: [],
      people: Array.from({ length: 102 }, (_, i) => ({
        id: String(i),
        english_name: 'Person ' + (i + 1),
        student_id: String(i + 1).padStart(4, '0'),
      })),
    }),
  )
  await page.getByText('Table', { exact: true }).click()
  await page.getByText('Edit table').click()
  await expect(page.locator('tbody tr')).toHaveCount(50)
  const last = page.getByLabel('Student ID row 50', { exact: true })
  await last.evaluate((el) => {
    // Firefox creates a separate DataTransfer for synthetic clipboard events.
    const event = new ClipboardEvent('paste', {
      clipboardData: new DataTransfer(), bubbles: true, cancelable: true,
    })
    event.clipboardData.setData('text/plain', '0900\tJapan\n0102\tChile')
    el.dispatchEvent(event)
  })
  await last.press('Enter')
  const next = page.getByLabel('Student ID row 51', { exact: true })
  await expect(next).toBeFocused()
  await expect(next).toHaveValue('0102')
  await page.getByText('Save changes').click()
  await expect(page.locator('#rowErrors')).toContainText('Row 102')
  expect(await page.evaluate(() => calls.length)).toBe(0)
  await next.fill('0901')
  await next.press('Shift+Enter')
  await expect(last).toHaveValue('0900')
  await page.getByText('＋ Row').click()
  await page.getByLabel('Student ID row 103').fill('0902')
  await page.getByText('Save changes').click()
  expect(
    await page.evaluate(() =>
      calls[0].changes.people.map((p) => [p.student_id, p.country]),
    ),
  ).toEqual([
    ['0900', 'Japan'],
    ['0901', 'Chile'],
    ['0902', null],
  ])
  await page.getByText('Previous', { exact: true }).click()
  await expect(next).toHaveValue('0901')
  await page.getByText('Cancel', { exact: true }).click()
  await expect(page.locator('.editgrid')).toHaveCount(0)
})

test('cell selection, caret, escape, copy, navigation and rejected keyboard save', async ({ page }) => {
  await open(page)
  await page.locator('[data-view=Table]').click()
  const order = () => page.locator('th[data-id]').evaluateAll((th) => th.map((t) => t.dataset.id))
  const view = await order()
  await page.getByText('Edit table').click()
  expect(await order()).toEqual(view)
  const sid = page.getByLabel('Student ID row 1')
  const country = page.getByLabel('Country row 1')
  await sid.click()
  await sid.press('ArrowRight')
  await expect(country).toBeFocused()
  await country.press('F2')
  await country.press('ArrowLeft')
  await expect(country).toBeFocused()
  await country.press('Escape')
  await country.press('x')
  await expect(country).toHaveValue('x')
  await country.press('Escape')
  await expect(country).toHaveValue('Japan')
  expect(
    await country.evaluate((el) => {
      const event = new ClipboardEvent('copy', {
        clipboardData: new DataTransfer(), bubbles: true, cancelable: true,
      })
      el.dispatchEvent(event)
      return event.clipboardData.getData('text/plain')
    }),
  ).toBe('Japan')
  await country.press('Shift+Tab')
  await expect(sid).toBeFocused()
  expect(await page.evaluate(() => calls.length)).toBe(0)
  await sid.fill('111')
  await sid.press('Tab')
  await expect(sid).toBeFocused()
  await expect(sid).toHaveClass('rejected')
  expect(await page.evaluate(() => calls[0].changes.people[0].id)).toBe('a')
})

test('mobile column controls, persistence, protected keys, reset and drag', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, 'viewer')
  await page.locator('[data-view=Table]').click()
  await page.getByRole('button', { name: 'Columns', exact: true }).click()
  await expect(page.getByLabel('Name', { exact: true })).toBeDisabled()
  await expect(page.getByText('Add column')).toHaveCount(0)
  await expect(page.getByText('Phone', { exact: true })).toHaveCount(0)
  await page.getByLabel('Chinese name', { exact: true }).uncheck()
  await page.getByLabel('Nicknames width').fill('211')
  await page.getByLabel('Nicknames width').press('Tab')
  await page.getByLabel('Move Nicknames up').click()
  await page.getByLabel('Close', { exact: true }).click()
  await open(page, 'viewer')
  await page.locator('[data-view=Table]').click()
  await expect(page.locator('th[data-id=cn]')).toHaveCount(0)
  await expect(page.locator('th[data-id=nicknames]')).toHaveCSS('width', '211px')
  await page.getByRole('button', { name: 'Columns', exact: true }).click()
  await page.getByLabel('Chinese name', { exact: true }).check()
  await page.getByLabel('Close', { exact: true }).click()
  await expect(page.locator('th').nth(2)).toHaveText('Nicknames')
  await page.getByRole('button', { name: 'Columns', exact: true }).click()
  await page.getByText('Reset layout').click()
  await page.getByLabel('Close', { exact: true }).click()
  await expect(page.locator('th').nth(2)).toHaveText('Chinese name')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('th[data-id=nicknames]').dragTo(page.locator('th[data-id=cn]'))
  await expect(page.locator('th').nth(2)).toHaveText('Nicknames')
})

test('filter and stacked sort preserve edits by ID and bulk fill uses only selected rows', async ({
  page,
}) => {
  await open(page)
  await page.locator('[data-view=Table]').click()
  await page.getByText('Edit table').click()
  await page.getByLabel('Room (include building) row 1').fill('New')
  await page.locator('th[data-id=country]').click()
  await page.locator('th[data-id=year]').click()
  await expect(page.locator('tbody tr').first()).toHaveAttribute('data-person', 'b')
  await page.getByLabel('Filter people').fill('003')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await page.getByLabel('Filter people').fill('')
  await page.getByLabel('Select row 1').check()
  await page.getByLabel('Select row 3').check()
  await page.getByLabel('Fill column').selectOption('major')
  page.once('dialog', (dialog) => dialog.accept('Math'))
  await page.getByText('Fill selected').click()
  await page.getByText('Save changes').click()
  const changed = await page.evaluate(() => calls[0].changes.people)
  expect(changed.find((p) => p.id === 'a').room).toBe('New')
  expect(
    changed
      .filter((p) => p.major === 'Math')
      .map((p) => p.id)
      .sort(),
  ).toEqual(['b', 'c'])
})

for (const width of [390,1280]) test('chat interpretation and guarded commands at ' + width, async ({page}) => {
  await page.setViewportSize({width,height:800})
  const q = await open(page,'administrator')
  await page.evaluate(() => {
    const [a,b,c] = fixtureSnapshot.people
    directory.receive({...fixtureSnapshot,revision:'2',people:[
      {...a,country:'Indonesia',birth_year:2003},
      {...b,country:'Thailand'},
      {...c,country:'Thailand',school_year:'2026'},
    ]})
  })
  await q.fill('/search Indo or Thai school year 2026 age descending')
  await expect(page.locator('#results')).toContainText('Filters: (Country = Indonesia OR Country = Thailand) AND School year = 2026 · Sort: age descending')
  await expect(page.locator('.result-row')).toHaveCount(2)
  await expect(page.locator('.result-row').first()).toContainText('Alex')
  await q.fill('ME')
  await expect(page.locator('.result-row')).toContainText('Rin Park')
  await q.fill('/view 003')
  await expect(page.locator('#results h2')).toContainText('Rin Park')
  for (const text of ['delete Alex','/delete Alex','/delete 003']) {
    await q.fill(text)
    await q.press('Enter')
    if (text === '/delete Alex') await expect(page.locator('#commandStatus')).toContainText('Ambiguous')
  }
  await expect(page.locator('dialog')).toContainText('Rin Park')
  await page.getByRole('button',{name:'Cancel'}).click()
  expect(await page.evaluate(() => calls)).toEqual([])
  await q.fill('/delete where country:Thailand')
  await q.press('Enter')
  await expect(page.locator('dialog li')).toHaveCount(2)
  page.once('dialog', dialog => dialog.accept())
  await page.locator('#confirmDisposition').click()
  await expect(page.locator('dialog')).toContainText('Stale draft')
  expect(await page.evaluate(() => calls)).toEqual([{rev:'2',changes:{people:[
    {id:'b',operation:'delete'},{id:'c',operation:'delete'},
  ]}}])
})

test('viewers cannot probe deletion or restore targets',async ({page}) => {
  const q = await open(page,'viewer')
  for (const command of ['/delete Alex','/restore 003']) {
    await q.fill(command)
    await q.press('Enter')
    await expect(page.locator('#commandStatus')).toContainText('Permission denied')
  }
  expect(await page.evaluate(() => calls)).toEqual([])
})

test('relationship chat rejects ambiguous peers and duplicates, previews one label removal with notes', async ({page}) => {
  const q = await open(page)
  await page.evaluate(() => directory.receive({...fixtureSnapshot, revision:'2', relationships:[{
    id:'pair', person_a_id:'a', person_b_id:'c', classifications:['Friend','Roommate'], description:'Old notes',
  }]}))
  for (const suffix of ['Alex #labels: Family', '001 #labels: friend', '001 #labels: Chess', '001 #remove labels: Friend, Roommate']) {
    await q.fill('/update 003 #relationship: ' + suffix)
    await q.press('Enter')
    await expect(page.locator('#commandStatus')).not.toBeEmpty()
    await expect(page.locator('dialog')).not.toBeVisible()
  }
  await q.fill('/update 003 #relationship: 001 #remove labels: Roommate #description: New notes')
  await q.press('Enter')
  await expect(page.locator('dialog')).toContainText('New notes')
  expect(await page.evaluate(() => calls)).toEqual([])
  await page.click('#confirmCommand')
  expect(await page.evaluate(() => calls[0].changes.relationships)).toEqual([{
    operation:'upsert', id:'pair', person_a_id:'a', person_b_id:'c', classifications:'Friend', description:'New notes',
  }])
})
