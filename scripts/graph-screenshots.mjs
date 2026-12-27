import { chromium } from '@playwright/test'
import { fixtureServer, fixture, mount } from './graph-fixture.mjs'
const server = await fixtureServer()
const browser = await chromium.launch({
  executablePath: process.env.CIRCLE_TEST_CHROMIUM,
  args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 940 },
    reducedMotion: 'reduce',
  })
  await mount(page, server, fixture(40))
  await page.click('[data-view=Network]')
  await page.waitForSelector('.loading', { state: 'hidden' })
  async function capture(name) {
    await page.locator('.network-shell').waitFor()
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )
    await page.screenshot({
      path: 'docs/network-' + name + '.png',
      fullPage: true,
    })
  }
  await capture('desktop')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.fill('[type=search]', '00006')
  await page.press('[type=search]', 'Enter')
  await capture('mobile')
} finally {
  await browser.close()
  await server.close()
}
