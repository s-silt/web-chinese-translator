/**
 * Public, signed-out coverage audit. Pass an unpacked Chrome build to --extension.
 * Each document is restored and resumed through its own extension content script;
 * the page, origin permissions and site DOM are unmodified by the harness.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, type BrowserContext, type Worker } from '@playwright/test'
import { createMatcher } from '../../src/core/matcher'
import { detectPages } from '../../src/core/page'
import { IGNORE_SELECTORS, IGNORE_TAGS, REENTRY_SELECTORS } from '../../src/core/ignore'
import * as ignore from '../../src/core/ignore'
import { splitSelectorList } from '../../src/core/selectors'
import { isCollectable } from '../../src/core/untranslated'
import { zhCN } from '../../src/locales/zh-CN'
import { FIXED_EXCLUDE_SELECTOR, FIXED_UI_SELECTOR, GENERAL_EXCLUDE_SELECTOR } from '../../src/translation/sites'
import { fixedTranslationWith } from '../../src/translation/dictionaries'
import { fixedColabTable } from '../coverage'
import { originalStrings, toTasks, type HarvestedPage, type Task } from '../harvest'
import { auditQueue } from './audit-queue'
import { COLAB_HOST, isEmptyShell, pageCollector, pageFailure } from './audit-sites'
import { longTaskLog, startLongTaskLog } from './audit-observe'
import { summarize } from './audit-summary'

const { values } = parseArgs({
  options: {
    urls: { type: 'string', default: 'scripts/harvest-urls.json' },
    extension: { type: 'string', default: '.output/chrome-mv3' },
    out: { type: 'string', default: 'artifacts/colab-opt/headless' },
    workers: { type: 'string', default: '2' },
    areas: { type: 'string' },
    collector: { type: 'string' },
  },
})
const concurrency = Number(values.workers)
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error('--workers must be 1–4')
const out = resolve(values.out)
await mkdir(resolve(out, 'raw'), { recursive: true })
const matcher = createMatcher(zhCN)
const table = await fixedColabTable()
const config = JSON.parse(await readFile(resolve(values.urls), 'utf8')) as Parameters<typeof toTasks>[0]
const queue = auditQueue(toTasks(config, values.areas ? new Set(values.areas.split(',')) : undefined))

interface Api {
  tabs: {
    query(query: object): Promise<{ id?: number; url?: string }[]>
    sendMessage(id: number, message: object, options: { frameId: number }): Promise<Record<string, unknown> | undefined>
  }
}
async function pageAction(worker: Worker, url: string, action: 'restore' | 'resume' | 'status') {
  return worker.evaluate(
    async ({ url, action }) => {
      const { chrome } = globalThis as unknown as { chrome: Api }
      const tabs = await chrome.tabs.query({})
      const tab = tabs.find((tab) => tab.url === url)
      if (tab?.id === undefined) return null
      const fixed = new URL(url).hostname === 'colab.research.google.com'
      const message = fixed
        ? action === 'status'
          ? { type: 'wt:status' }
          : { type: 'wt:page-action', action, url }
        : action === 'status'
          ? { type: 'gcn:get-status' }
          : { type: 'gcn:page-translation', action, url }
      return await chrome.tabs.sendMessage(tab.id, message, { frameId: 0 }).catch(() => null)
    },
    { url, action },
  )
}

export interface AuditRow {
  url: string
  area: string
  finalUrl?: string
  status?: number
  excluded?: string
  error?: string
  extensionActive?: boolean
  extensionStatus?: unknown
  rawStrings?: number
  controls?: {
    eligible: number
    observedChinese: number
    matchedExpected: number
    expected: number
    detached: number
    unchanged: number
  }
  selectors?: { tested: string[]; hits: string[]; invalid: string[] }
  consoleErrors: string[]
  pageErrors: string[]
  consoleErrorEvents: number
  pageErrorEvents: number
  longTasks?: { start: number; duration: number }[] | null
  timings: { startedAt: string; elapsedMs?: number; resumeStartMs?: number; resumeEndMs?: number }
  misses?: Record<string, number>
}
const rows: AuditRow[] = []
const raw = new Map<string, HarvestedPage[]>()
const write = async (file: string, data: unknown) => writeFile(resolve(out, file), JSON.stringify(data, null, 1) + '\n')
const hostRetryAfter = new Map<string, number>()
const GH_CONTROLS =
  'button,a,nav,label,summary,h1,h2,h3,h4,h5,h6,th,[role="button"],[role="menuitem"],[role="tab"],[role="option"],[role="toolbar"]'
function diagnostic(message: string): string {
  return message
    .replace(/https?:\/\/[^\s"'<>]+/g, (raw) => {
      try {
        const u = new URL(raw)
        return u.origin + u.pathname
      } catch {
        return '[url]'
      }
    })
    .replace(/\b(?:Bearer\s+\S+|gh[pousr]_\w+|github_pat_\w+|AIza[\w-]{30,})/gi, '[redacted]')
    .slice(0, 500)
}
async function visit(context: BrowserContext, worker: Worker, task: Task) {
  const start = performance.now()
  const row: AuditRow = {
    url: task.url,
    area: task.area,
    consoleErrors: [],
    pageErrors: [],
    consoleErrorEvents: 0,
    pageErrorEvents: 0,
    timings: { startedAt: new Date().toISOString() },
  }
  const page = await context.newPage()
  const addError = (arr: string[], msg: string) => {
    const clean = diagnostic(msg)
    if (!arr.includes(clean)) arr.push(clean)
  }
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      row.consoleErrorEvents++
      const source = msg.location()
      addError(row.consoleErrors, source.url ? msg.text() + ' @ ' + source.url + ':' + source.lineNumber : msg.text())
    }
  })
  page.on('pageerror', (error) => {
    row.pageErrorEvents++
    addError(row.pageErrors, error.message)
  })
  try {
    const precluded = pageFailure(task.url, task.url, 200)
    if (precluded) {
      row.excluded = precluded
      return
    }
    const hostname = new URL(task.url).hostname
    const throttle = (hostRetryAfter.get(hostname) ?? 0) - Date.now()
    if (throttle > 60_000) {
      row.excluded = 'deferred by Retry-After'
      return
    }
    if (throttle > 0) await delay(throttle)
    const response = await page.goto(task.url, { waitUntil: 'domcontentloaded', timeout: 40_000 })
    row.status = response?.status() ?? 0
    if (row.status === 429) {
      const header = await response?.headerValue('retry-after')
      const seconds = header ? Number(header) : NaN
      const retryTime = Number.isFinite(seconds) ? Date.now() + seconds * 1000 : Date.parse(header ?? '')
      hostRetryAfter.set(hostname, Number.isFinite(retryTime) ? retryTime : Date.now() + 60_000)
    }
    row.finalUrl = page.url()
    row.excluded = pageFailure(task.url, row.finalUrl, row.status)
    if (row.excluded) return
    const colab = hostname === COLAB_HOST
    if (colab) {
      await page
        .locator('colab-toolbar, colab-menu-bar, [role="menubar"], #top-toolbar')
        .first()
        .waitFor({ state: 'attached', timeout: 8000 })
        .catch(() => {})
    }
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {})
    const url = page.url()
    row.finalUrl = url
    row.excluded = pageFailure(task.url, url, row.status)
    if (row.excluded) return
    const status = await pageAction(worker, url, 'status')
    row.extensionStatus = status
    row.extensionActive = Boolean(colab ? (status?.status as { fixed?: boolean } | undefined)?.fixed : status?.active)
    if (row.extensionActive && (await pageAction(worker, url, 'restore'))?.ok !== true)
      throw new Error('Extension restore failed')
    const scopes = colab ? [] : detectPages(new URL(url))
    const collector = await pageCollector(page, values.collector)
    // The baseline predates the Colab rules; test the selectors supplied by the build's own source.
    const colabProtection = (ignore as { COLAB_CONTENT_SELECTOR?: string }).COLAB_CONTENT_SELECTOR ?? ''
    const selectors = colab
      ? [
          ...new Set(
            [GENERAL_EXCLUDE_SELECTOR, FIXED_EXCLUDE_SELECTOR, colabProtection, FIXED_UI_SELECTOR]
              .flatMap(splitSelectorList)
              .filter(Boolean),
          ),
        ]
      : [...new Set([...IGNORE_SELECTORS, ...REENTRY_SELECTORS, ...matcher.ignoreSelectors(scopes)])]
    const skip = colab
      ? ''
      : [...IGNORE_TAGS]
          .map((tag) => tag.toLowerCase())
          .concat(IGNORE_SELECTORS, matcher.ignoreSelectors(scopes))
          .join(',')
    const snap = await collector.evaluateHandle((api, args) => api.takeSnapshot(args), {
      colab,
      selectors,
      controls: GH_CONTROLS,
      exclude: skip,
    })
    try {
      const source = colab
        ? await collector.evaluate((api, sample) => api.harvestFixed(sample), snap)
        : await originalStrings(page)
      row.rawStrings = source.length
      const meta = await snap.evaluate((s) => ({
        title: s.documentTitle,
        length: s.visibleTextLength,
        selectors: s.selectors,
      }))
      if (isEmptyShell(meta.title, meta.length, source.length)) {
        row.excluded = 'empty or challenge shell'
        return
      }
      row.selectors = { tested: selectors, ...meta.selectors }
      if (source.length === 0) {
        row.error = 'Rendered page yielded zero source candidates'
        return
      }
      const harvested = raw.get(task.area) ?? []
      harvested.push({ url: task.url, finalUrl: url, status: row.status, redirected: false, scopes, strings: source })
      raw.set(task.area, harvested)
      const links = await page
        .locator('a[href]')
        .evaluateAll((nodes) => [...new Set(nodes.map((node) => (node as HTMLAnchorElement).href))])
      queue.visit(task.url, links)
      row.timings.resumeStartMs = await page.evaluate(() => performance.now())
      if (row.extensionActive && (await pageAction(worker, url, 'resume'))?.ok !== true)
        throw new Error('Extension resume failed')
      await delay(colab ? 1800 : 300)
      row.timings.resumeEndMs = await page.evaluate(() => performance.now())
      const measurements = await collector.evaluate((api, sample) => api.readObserved(sample), snap)
      const controls = { eligible: 0, observedChinese: 0, matchedExpected: 0, expected: 0, detached: 0, unchanged: 0 }
      const missing = new Map<string, number>()
      for (const { source, result } of measurements) {
        if (!isCollectable(source)) continue
        controls.eligible++
        const expected = colab ? fixedTranslationWith(table, source) : matcher.translate(source, scopes)
        if (expected !== undefined) controls.expected++
        if (result === null) controls.detached++
        else if (result === source) {
          controls.unchanged++
          if (expected === undefined) missing.set(source, (missing.get(source) ?? 0) + 1)
        } else if (/\p{Script=Han}/u.test(result)) controls.observedChinese++
        if (expected !== undefined && expected === result) controls.matchedExpected++
      }
      row.controls = controls
      row.misses = Object.fromEntries([...missing].sort((a, b) => b[1] - a[1]))
    } finally {
      await snap.dispose()
      await collector.dispose()
    }
  } catch (error) {
    row.error = diagnostic(String(error))
  } finally {
    row.longTasks = await page.evaluate(longTaskLog).catch(() => null)
    await page.close()
    row.timings.elapsedMs = Math.round(performance.now() - start)
    rows.push(row)
    process.stdout.write(
      `[${rows.length}] ${row.status ?? '-'} ${row.url} ${row.error ?? row.excluded ?? 'strings=' + row.rawStrings}\n`,
    )
  }
}
const extension = resolve(values.extension)
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  locale: 'en-US',
  viewport: { width: 1440, height: 900 },
  args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
})
try {
  await context.addInitScript(startLongTaskLog)
  await context.addInitScript({ content: 'globalThis.__name = (fn) => fn' })
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }))
  const version = await worker.evaluate(
    () =>
      (
        globalThis as unknown as {
          chrome: { runtime: { getManifest(): { version: string } } }
        }
      ).chrome.runtime.getManifest().version,
  )
  async function drainQueue() {
    for (let task = queue.next(); task; task = queue.next()) await visit(context, worker, task)
  }
  await Promise.all(Array.from({ length: concurrency }, drainQueue))
  for (const [area, pages] of raw) await write('raw/' + area + '.json', { area, pages })
  await write('audit.json', {
    version,
    browser: context.browser()?.version(),
    bun: process.versions.bun,
    locale: 'en-US',
    initialUrls: queue.initialUrls,
    expandedUrls: queue.size,
    pages: rows.map((row) => ({ ...row, configuredAreas: queue.areas(row.url) })),
  })
  await write('audit-summary.json', summarize(rows))
  if (rows.every((row) => !row.controls)) throw new Error('No public pages were measured; inspect audit.json')
} finally {
  await context.close()
}
