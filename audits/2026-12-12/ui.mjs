import { chromium } from '@playwright/test'
import { resolve } from 'node:path'
const path = resolve('.output/chrome-mv3')
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  locale: 'en-US',
  args: ['--disable-extensions-except=' + path, '--load-extension=' + path, '--lang=zh-CN', '--no-proxy-server'],
})
try {
  await ctx.route(/^https?:\/\//, (route) => route.abort())
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 12000 }))
  const base =
    new URL(sw.url()).origin === 'null' ? 'chrome-extension://' + new URL(sw.url()).host : new URL(sw.url()).origin
  const page = await ctx.newPage()
  await page.addInitScript(() => {
    const obs = { perm: 0, config: 0, vault: 0 }
    window.obs = obs
    const intercept = (obj, name, count) => {
      const orig = obj[name]
      obj[name] = function (...args) {
        count(...args)
        return orig.apply(this, args)
      }
    }
    intercept(chrome.permissions, 'contains', () => obs.perm++)
    intercept(chrome.runtime, 'sendMessage', (m) => {
      if (m.type === 'wt:get-config') obs.config++
    })
    intercept(IDBObjectStore.prototype, 'getAll', function () {
      obs.vault++
    })
    const mo = new MutationObserver(() => {
      if (!document.querySelector('[data-test="wt-translate-page"]') || !document.querySelector('.popup')) return
      document.documentElement.getBoundingClientRect()
      obs.boot = performance.now() - performance.getEntriesByName('gcn:popup-boot')[0].startTime
      mo.disconnect()
    })
    mo.observe(document, { childList: true, subtree: true })
  })
  await page.goto(base + '/options.html')
  await page.waitForSelector('[data-test="nav-wt-dictionary-title"]')
  await page.waitForTimeout(800)
  const options = await page.evaluate(() => ({
    ...window.obs,
    switches: document.querySelectorAll('[role="switch"]').length,
    dict: !!document.getElementById('wt-dictionary-title'),
    learn: !!document.getElementById('wt-learning-title'),
  }))
  await page.click('[data-test="nav-wt-dictionary-title"]')
  await page.waitForSelector('[data-test="wt-dict-devin"]')
  await page.waitForTimeout(250)
  const dict = await page.evaluate(() => ({ ...window.obs }))
  await page.setViewportSize({ width: 360, height: 600 })
  await page.goto(base + '/popup.html')
  const popup = []
  for (let i = 0; i < 21; i++) {
    await page.waitForFunction(() => window.obs?.boot > 0, null, { timeout: 5000 })
    const value = await page.evaluate(() => window.obs.boot)
    if (i > 0) popup.push(value)
    if (i < 20) await page.reload()
  }
  popup.sort((a, b) => a - b)
  process.stdout.write(
    JSON.stringify(
      { options, dict, popup: { n: popup.length, median: popup[10], p95: popup[18], ms: popup } },
      null,
      2,
    ),
  )
} finally {
  await ctx.close()
}
