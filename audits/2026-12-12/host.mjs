import { chromium } from '@playwright/test'
import { resolve } from 'node:path'
const extension = resolve('.output/chrome-mv3')
const url = 'https://huggingface.co/settings/local-performance'
const html =
  '<!doctype html><meta charset=utf-8><h1>Sample document for rendering metrics</h1><button id=trigger>Cancel</button><div id=list>' +
  '<button>Cancel</button>'.repeat(180) +
  '</div><script>trigger.onclick=()=>{list.replaceChildren(...Array.from({length:200},()=>{let e=document.createElement("button");e.textContent="Close";return e}))}</script>'
async function collect(enabled) {
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    locale: 'en-US',
    args: enabled
      ? [
          '--disable-extensions-except=' + extension,
          '--load-extension=' + extension,
          '--lang=zh-CN',
          '--no-proxy-server',
        ]
      : ['--disable-extensions', '--lang=zh-CN', '--no-proxy-server'],
  })
  try {
    await ctx.route(/^https?:/, (r) =>
      r.request().url() === url ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }) : r.abort(),
    )
    if (enabled && !ctx.serviceWorkers()[0]) await ctx.waitForEvent('serviceworker', { timeout: 15000 })
    const page = await ctx.newPage()
    await page.addInitScript(() => {
      const m = (window.m = { fcp: null, lcp: null, interaction: null })
      for (const type of ['paint', 'largest-contentful-paint', 'event']) {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            if (e.name === 'first-contentful-paint') m.fcp = e.startTime
            if (e.entryType === 'largest-contentful-paint') m.lcp = e.startTime
            if (e.entryType === 'event' && e.interactionId) m.interaction = Math.max(m.interaction ?? 0, e.duration)
          }
        }).observe({ type, buffered: true, ...(type === 'event' ? { durationThreshold: 16 } : {}) })
      }
    })
    const raw = []
    for (let i = 0; i < 13; i++) {
      await page.goto(url)
      if (enabled)
        await page.waitForFunction(() => document.querySelector('#trigger')?.textContent === '取消', null, {
          timeout: 5000,
        })
      await page.waitForTimeout(160)
      await page.click('#trigger')
      await page.waitForTimeout(200)
      const sample = await page.evaluate(() => ({
        ...window.m,
        translated: [...document.querySelectorAll('#list button')].filter((n) => n.textContent === '关闭').length,
      }))
      if (i) raw.push(sample)
    }
    const summary = {}
    for (const field of ['fcp', 'lcp', 'interaction', 'translated']) {
      const values = raw
        .map((r) => r[field])
        .filter((n) => n !== null)
        .sort((a, b) => a - b)
      summary[field] = {
        count: values.length,
        median: values[Math.floor(values.length / 2)] ?? null,
        p95: values[Math.ceil(values.length * 0.95) - 1] ?? null,
      }
    }
    return { summary, raw }
  } finally {
    await ctx.close()
  }
}
process.stdout.write(JSON.stringify({ control: await collect(false), extension: await collect(true) }, null, 2))
