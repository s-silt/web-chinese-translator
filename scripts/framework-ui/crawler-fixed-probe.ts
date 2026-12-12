/** bun scripts/framework-ui/crawler-fixed-probe.ts fixed-browser.js output.json [github-browser.js]
 * Build the payload from the exact commit to check:
 * bun x esbuild scripts/framework-ui/crawler-fixed-page.ts --bundle --format=iife --global-name=wctFixed --target=chrome120 --outfile=fixed-browser.js
 * bun x esbuild scripts/framework-ui/crawler-github-page.ts --bundle --format=iife --global-name=wctGithub --target=chrome120 --outfile=github-browser.js
 * The common dictionary is tested as enabled for these optional demo origins.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'
import type { measure } from './crawler-fixed-page'
import type { measure as githubMeasure } from './crawler-github-page'
type Library = { measure: typeof measure }
const [payload, out, githubPayload] = process.argv.slice(2)
if (!payload || !out) throw Error('Pass browser bundle and output paths')
const source = readFileSync(payload, 'utf8')
const targets = [
  ['https://www.radix-ui.com/primitives/docs/components/tooltip', 'Toggle theme', 'radix'],
  ['https://ui.shadcn.com/docs/components/radix/tooltip', 'This feature is currently unavailable', 'tooltip'],
  ['https://ui.shadcn.com/docs/components/radix/sonner', 'Event has been created', 'toast'],
] as const
const rows: unknown[] = []
const langs = ['zh-CN', 'zh-TW', 'ja', 'ko'] as const
const browser = await chromium.launch({ headless: true })
const start = performance.now()
try {
  for (const [url, term, mode] of targets)
    for (const lang of langs) {
      const context = await browser.newContext({
        locale: 'en-US',
        viewport: { width: 1360, height: 900 },
        serviceWorkers: 'block',
        acceptDownloads: false,
      })
      const page = await context.newPage()
      try {
        const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
        if (!response?.ok() || new URL(page.url()).hostname !== new URL(url).hostname)
          throw Error('Unexpected status or origin')
        await page.waitForTimeout(1000)
        await context.route('**/*', (r) =>
          ['GET', 'HEAD', 'OPTIONS'].includes(r.request().method()) ? r.continue() : r.abort(),
        )
        const button =
          mode === 'radix'
            ? page.getByRole('button', { name: 'Toggle theme', exact: true })
            : mode === 'toast'
              ? page.getByRole('button', { name: /^Show (toast|notification)$/i })
              : page.locator('main [data-slot="tooltip-trigger"]')
        const found = await button.all()
        let visible = false
        for (const trigger of found.slice(0, 15)) {
          if (!(await trigger.isVisible())) continue
          if (mode === 'toast') await trigger.click({ timeout: 2200 })
          else await trigger.hover({ timeout: 2200 })
          await page.waitForTimeout(mode === 'toast' ? 150 : 900)
          if (
            await page
              .locator(mode === 'toast' ? '[data-sonner-toast] [data-title]' : '[role=tooltip]')
              .filter({ hasText: term })
              .count()
          ) {
            visible = true
            break
          }
        }
        if (!visible) throw Error('Expected public control did not open')
        if (mode === 'toast')
          await page
            .locator('[data-sonner-toast]')
            .first()
            .hover({ timeout: 1000 })
            .catch(() => undefined)
        const lib = await page.evaluateHandle<Library>('(() => {' + source + ';return wctFixed;})()')
        const result = await lib.evaluate((m, params) => m.measure(params.term, params.lang), { term, lang })
        rows.push({ url, status: response.status(), ...result })
      } catch (err) {
        rows.push({
          url,
          lang,
          source: term,
          error: err instanceof Error ? err.message.slice(0, 180) : 'unknown error',
        })
      } finally {
        await context.close()
        writeFileSync(out, JSON.stringify({ seconds: (performance.now() - start) / 1000, rows }, null, 2))
      }
    }
  if (githubPayload) {
    const github = readFileSync(githubPayload, 'utf8')
    for (const lang of ['zh-CN', 'zh-TW'] as const) {
      const url = 'https://github.com/vuejs/core/issues'
      const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block', acceptDownloads: false })
      const page = await context.newPage()
      try {
        const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
        if (!response?.ok() || page.url() !== url) throw Error('Issues page unavailable')
        await page.getByRole('button', { name: 'Filter by issue type', exact: true }).click({ timeout: 5000 })
        await page
          .getByText('An unexpected problem or behavior', { exact: true })
          .first()
          .waitFor({ state: 'visible', timeout: 3000 })
        const lib = await page.evaluateHandle<{ measure: typeof githubMeasure }>(
          '(() => {' + github + ';return wctGithub;})()',
        )
        rows.push({
          url,
          status: response.status(),
          ...(await lib.evaluate((api, language) => api.measure(language), lang)),
        })
      } catch (error) {
        rows.push({ url, lang, error: error instanceof Error ? error.message.slice(0, 180) : 'unknown error' })
      } finally {
        await context.close()
        writeFileSync(out, JSON.stringify({ seconds: (performance.now() - start) / 1000, rows }, null, 2))
      }
    }
  }
} finally {
  await browser.close()
}
