import { chromium } from '@playwright/test'
import { fixtureServer, fixture, mount } from './graph-fixture.mjs'

const server = await fixtureServer()
const browser = await chromium.launch({
  executablePath: process.env.CIRCLE_TEST_CHROMIUM,
  args: ['--enable-unsafe-swiftshader'],
})
try {
  console.log(browser.version())
  for (const count of [50, 250, 500, 1000]) {
    for (const dense of [false, true]) {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 800 },
      })
      const data = fixture(count, dense)
      await mount(page, server, data)
      const cdp = await page.context().newCDPSession(page)
      async function heap() {
        await cdp.send('HeapProfiler.collectGarbage')
        return (
          (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576
        ).toFixed(2)
      }
      const result = await page.evaluate(async () => {
        const $ = (s) => document.querySelector(s)
        const frame = () => new Promise(requestAnimationFrame)
        const now = () => performance.now()
        let layout
        window.Worker = class extends Worker {
          constructor(...args) {
            super(...args)
            this.addEventListener('message', (e) => (layout = e.data.elapsed))
          }
        }
        window.openGraph = async () => {
          const start = now()
          $('[data-view=Network]').click()
          const sync = now() - start
          while (!$('.loading').hidden) {
            if (now() - start > 30000 || $('.network-shell').hidden)
              throw Error('Graph unavailable')
            await frame()
          }
          const ready = now() - start
          await frame()
          await frame()
          return { sync, layout, ready, first: now() - start }
        }
        const result = await openGraph()
        const canvas = $('canvas')
        const gl = canvas.getContext('webgl2')
        const info = gl.getExtension('WEBGL_debug_renderer_info')
        if (info)
          result.renderer = gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
        let start = now()
        for (let i = 0; i < 30; i++) {
          canvas.dispatchEvent(
            new WheelEvent('wheel', {
              deltaY: i % 2 ? 30 : -30,
              cancelable: true,
            }),
          )
          await frame()
        }
        result.fps = 30000 / (now() - start)
        const search = $('[type=search]')
        const overlay = $('canvas + canvas').getContext('2d')
        const arc = overlay.arc
        let point
        overlay.arc = function (x, y, ...rest) {
          point = { x, y }
          return arc.call(this, x, y, ...rest)
        }
        start = now()
        search.value = '00000'
        search.dispatchEvent(new Event('input'))
        document.body.offsetHeight
        result.search = now() - start
        await frame()
        await frame()
        const box = canvas.getBoundingClientRect()
        const pointer = {
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
          clientX: box.left + point.x,
          clientY: box.top + point.y,
        }
        start = now()
        for (const name of ['pointerdown', 'pointerup'])
          canvas.dispatchEvent(new PointerEvent(name, pointer))
        document.body.offsetHeight
        result.select = now() - start
        if ($('#open').hidden) throw Error('Selection failed')
        $('#reset').click()
        start = now()
        $('.network-mode select').value = 'full'
        $('.network-mode select').dispatchEvent(new Event('change', { bubbles: true }))
        $('[name=kind][value=Family]').click()
        document.body.offsetHeight
        result.filter = now() - start
        if (
          !$('.graph-info span').textContent.includes(
            snapshot.relationships.filter(
              (e) => e.classifications.includes('Family'),
            ).length + ' connections',
          )
        )
          throw Error('Filter did not apply')
        $('#reset').click()
        await frame()
        snapshot.revision = '2'
        snapshot.relationships[0].classifications = ['Conflict']
        start = now()
        directory.receive(snapshot)
        while (!$('.loading').hidden) {
          if (now() - start > 30000) throw Error('Update timeout')
          await frame()
        }
        result.update = now() - start
        return result
      })
      const before = await heap()
      const cycles = await page.evaluate(async () => {
        const samples = []
        for (let i = 0; i < 3; i++) {
          const start = performance.now()
          for (const view of ['Cards', 'Table'])
            document.querySelector('[data-view=' + view + ']').click()
          await openGraph()
          samples.push(performance.now() - start)
        }
        return samples.reduce((a, b) => a + b) / samples.length
      })
      console.log(
        JSON.stringify(
          {
            count,
            edges: data.relationships.length,
            ...result,
            before,
            after: await heap(),
            cycles,
          },
          (_, v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v),
        ),
      )
      await page.close()
    }
  }
} finally {
  await browser.close()
  await server.close()
}
