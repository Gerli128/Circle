import { chromium } from '@playwright/test'
import { resolve } from 'node:path'

const browser = await chromium.launch({
  executablePath: process.env.CIRCLE_TEST_CHROMIUM,
})
try {
  console.log(browser.version())
  for (const count of [500, 1000]) {
    const samples = []
    for (let run = 0; run < 3; run++) {
      const page = await browser.newPage()
      await page.route('http://localhost/**', (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><link rel="stylesheet" href="/circle.css"><main id="app"></main><dialog></dialog>',
          })
        return route.fulfill({
          path: resolve('web/src', path.slice(1)),
          contentType: path.endsWith('.css') ? 'text/css' : 'text/javascript',
        })
      })
      await page.goto('http://localhost/')
      const result = await page.evaluate(async (count) => {
        const { mountDirectory } = await import('/directory.mjs')
        const people = Array.from({ length: count }, (_, i) => ({
          id: crypto.randomUUID(),
          english_name: 'Fixture ' + i,
          student_id: String(i).padStart(6, '0'),
          country: i % 2 ? 'Japan' : 'Canada',
          school_year: '2026',
          room: String(i + 100),
          major: 'Engineering',
          academic_track: 'EE',
          class_name: 'Group ' + (i % 5),
        }))
        const snapshot = { people, revision: '1', relationships: [], notes: [] }
        const metrics = {}
        const $ = (s) => document.querySelector(s)
        const action = (name) => $('[data-action="' + name + '"]').click()
        const time = async (name, fn) => {
          await new Promise(requestAnimationFrame)
          const start = performance.now()
          await fn()
          document.body.getBoundingClientRect()
          metrics[name] = Math.round((performance.now() - start) * 10) / 10
        }
        const directory = mountDirectory({
          app: $('main'),
          modal: $('dialog'),
          role: 'editor',
          report: () => {},
          apply: async (_, changes) => {
            if (
              changes.people.length !== 100 ||
              !changes.people.some((p) => p.room === 'Lab 99')
            )
              throw Error('Unexpected batch')
            const updated = new Map(changes.people.map((row) => [row.id, row]))
            return {
              ...snapshot,
              revision: '2',
              people: people.map((p) => updated.get(p.id) ?? p),
            }
          },
        })
        directory.receive(snapshot)
        await time('render', () => $('[data-view=Table]').click())
        const filter = $('[data-filter=country]')
        const set = (value) => {
          filter.value = value
          filter.dispatchEvent(new Event('change', { bubbles: true }))
        }
        await time('filter', () => set('Japan'))
        set('')
        await time('sort', () => $('th[data-id=room]').click())
        await time('edit', () => action('enterTableEdit'))
        metrics.inputs = document.querySelectorAll('.editgrid input').length
        const input = $('[data-r="0"][data-c="2"]')
        const edit = (value) => {
          input.value = value
          input.dispatchEvent(new Event('input', { bubbles: true }))
        }
        const sid = input.value
        await time('cell', () =>
          edit(document.querySelector('[data-r="1"][data-c="2"]').value),
        )
        await time('invalid', () => action('saveTable'))
        if (!$('#rowErrors').textContent) throw Error('Duplicate missed')
        edit(sid)
        const clipboardData = new DataTransfer()
        clipboardData.setData(
          'text/plain',
          Array.from(
            { length: 100 },
            (_, i) => 'Lab ' + i + '\tScience\tG',
          ).join('\n'),
        )
        await time('paste', () =>
          $('[data-r="0"][data-c="8"]').dispatchEvent(
            new ClipboardEvent('paste', {
              bubbles: true,
              cancelable: true,
              clipboardData,
            }),
          ),
        )
        await time('save', () => action('saveTable'))
        if ($('.editgrid')) throw Error('Missing save')
        return metrics
      }, count)
      // Compare retained JS heap after a successful save and repeated edit/cancel cycles.
      const session = await page.context().newCDPSession(page)
      async function heap() {
        await session.send('HeapProfiler.collectGarbage')
        return (
          Math.round(
            ((await session.send('Runtime.getHeapUsage')).usedSize / 1048576) *
              100,
          ) / 100
        )
      }
      result.heapMiB = await heap()
      await page.evaluate(() => {
        for (let i = 0; i < 3; i++) {
          document.querySelector('[data-action=enterTableEdit]').click()
          document.querySelector('[data-action=leaveTableEdit]').click()
        }
      })
      result.afterCyclesMiB = await heap()
      samples.push(result)
      console.log(count, JSON.stringify(result))
      await page.close()
    }
    console.log(
      'Median',
      count,
      JSON.stringify(
        Object.fromEntries(
          Object.keys(samples[0]).map((key) => [
            key,
            samples.map((row) => row[key]).sort((a, b) => a - b)[1],
          ]),
        ),
      ),
    )
  }
} finally {
  await browser.close()
}
