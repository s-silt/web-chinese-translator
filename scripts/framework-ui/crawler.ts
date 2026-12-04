/** bun scripts/framework-ui/crawler.ts <out-dir> [manifest.json] [--demos-only]
 * See crawler-cloud.py for an isolated Colab execution. Results are checkpointed per page.
 */
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type Frame, type Locator, type Page } from '@playwright/test'
import { build } from 'esbuild'
import { toTasks, type Task } from '../harvest'
import { auditQueue } from '../colab-opt/audit-queue'
import { isSensitivePath } from '../../src/core/untranslated'
import type { Sample, Surface } from './crawler-observe'

const radix = 'https://www.radix-ui.com/primitives/docs/components/'
const shad = 'https://ui.shadcn.com/docs/components/radix/'
const primer = 'https://primer.style/product/components/'
export const demos = [
  ...['dialog', 'dropdown-menu', 'popover', 'context-menu', 'tooltip', 'toast'].map((slug) => radix + slug),
  ...['dialog', 'menu', 'popover'].map((slug) => 'https://headlessui.com/react/' + slug),
  ...['dialog', 'menu', 'popover'].map((slug) => 'https://headlessui.com/examples/react-' + slug),
  ...['dialog', 'dropdown-menu', 'popover', 'command', 'context-menu', 'tooltip', 'sonner'].map((slug) => shad + slug),
  ...['dialog', 'action-menu', 'tooltip'].map((slug) => primer + slug + '/'),
]
const docsHosts = new Set(['www.radix-ui.com', 'radix-ui.com', 'headlessui.com', 'ui.shadcn.com', 'primer.style'])
const productHosts = new Set(['github.com', 'gist.github.com', 'colab.research.google.com'])
export function allowedPage(raw: string) {
  try {
    const u = new URL(raw)
    return (
      u.protocol === 'https:' &&
      !u.port &&
      !u.username &&
      !u.password &&
      (docsHosts.has(u.hostname) || productHosts.has(u.hostname)) &&
      !isSensitivePath(u.pathname)
    )
  } catch {
    return false
  }
}
export interface Action {
  kind: string
  outcome: string
  fresh: Surface[]
}
export interface Visit {
  url: string
  finalUrl: string
  area: string
  status: number
  outcome: string
  seconds: number
  actions: Action[]
  samples: Sample[]
}
type Library = typeof import('./crawler-observe')
let collectorSource: Promise<string>
function library(frame: Frame) {
  collectorSource ??= process.env.WCT_OBSERVER
    ? Promise.resolve(readFileSync(process.env.WCT_OBSERVER, 'utf8'))
    : build({
        entryPoints: ['scripts/framework-ui/crawler-observe.ts'],
        bundle: true,
        write: false,
        format: 'iife',
        globalName: 'wctUI',
      }).then((r) => r.outputFiles[0]!.text)
  return collectorSource.then((src) => frame.evaluateHandle<Library>('(() => {' + src + '; return wctUI;})()'))
}
const demoLabels =
  /^(?:Edit profile|Open dialog|Show dialog|Open menu|Open popover|Open|Options|Customise options|Customize options|Update dimensions|Dimensions|Show toast|Show notification|Add to calendar|Solutions|My account|Account options|Open command menu|Open command palette|Toggle command menu)$/i
const publicLabels =
  /^(?:Open navigation menu|Open global navigation menu|Open user navigation menu|More options|More actions|Additional navigation options|Navigation menu|Open menu|Code|View|Tools|Runtime|Edit|Insert|Help)$/i
async function firstVisible(locator: Locator): Promise<Locator | undefined> {
  for (const el of (await locator.all()).slice(0, 25)) if (await el.isVisible()) return el
}
async function trigger(frame: Frame, docs: boolean) {
  const named = await firstVisible(frame.getByRole('button', { name: docs ? demoLabels : publicLabels }))
  if (named) return named
  if (docs)
    return firstVisible(
      frame.locator(
        'main button[aria-haspopup]:not([type="submit"]),button[data-headlessui-state][aria-haspopup],button[id^="headlessui-menu-button"],button[data-slot="dropdown-menu-trigger"],button[data-slot="dialog-trigger"],button[data-slot="popover-trigger"]',
      ),
    )
}
async function inspectFrame(page: Page, frame: Frame, url: URL, area: string, keys: boolean) {
  const lib = await library(frame)
  const docs = docsHosts.has(url.hostname)
  const samples = await lib.evaluate((c, b) => c.samples(b), docs)
  const actions: Action[] = []
  const snapshot = () => lib.evaluate((c) => c.surfaces())
  if (url.hostname === 'headlessui.com' && url.pathname.startsWith('/examples/')) {
    const initial = await snapshot()
    if (initial.length) {
      actions.push({ kind: 'initial demo state', outcome: 'visible on arrival', fresh: initial })
      await page.keyboard.press('Escape')
      await page.waitForTimeout(450)
    }
  }
  async function attempt(kind: string, action?: () => Promise<unknown>, delay = 220) {
    if (!action) {
      actions.push({ kind, outcome: 'no trigger', fresh: [] })
      return
    }
    try {
      const before = new Set((await snapshot()).map((row) => row.signature))
      await action()
      await page.waitForTimeout(delay)
      const fresh = (await snapshot()).filter((row) => !before.has(row.signature))
      actions.push({ kind, outcome: fresh.length ? 'opened' : 'no new visible surface', fresh })
    } catch (error) {
      actions.push({ kind, outcome: error instanceof Error ? error.name : 'interaction error', fresh: [] })
    } finally {
      await page.keyboard.press('Escape').catch(() => undefined)
      await page.mouse.move(1, 1).catch(() => undefined)
      await page.waitForTimeout(85)
    }
  }
  const button = await trigger(frame, docs)
  if (url.hostname === 'github.com' && (keys || process.argv.includes('--focused'))) {
    for (const [name, pattern] of [
      ['global-products', /^Products$/i],
      ['global-developers', /^Developers$/i],
      ['global-businesses', /^Businesses$/i],
      ['global-resources', /^Resources$/i],
      ['search-dialog', /^Search or jump to/i],
      ['issue-sort', /^Sort by Newest/i],
      ['issue-types', /^Filter by issue type$/i],
      ['release-compare', /^Compare$/i],
    ] as const) {
      const target = await firstVisible(frame.getByRole('button', { name: pattern }))
      await attempt(name, target ? () => target.click({ timeout: 2300 }) : undefined, 520)
    }
  }
  if (url.hostname === 'colab.research.google.com' && frame === page.mainFrame()) {
    for (const id of ['file-menu-button', 'runtime-menu-button']) {
      const target = frame.locator('#' + id + '[role=button]').first()
      await attempt(
        id,
        (await target.count()) ? () => target.evaluate((el) => (el as HTMLElement).click()) : undefined,
        350,
      )
    }
  }
  const safe =
    button &&
    (await button.evaluate(
      (el) =>
        !el.closest('a,[contenteditable],.monaco-editor,.comment-body') &&
        !((el as HTMLButtonElement).form && (el as HTMLButtonElement).type === 'submit'),
    ))
  if (!url.pathname.includes('context-menu') && !url.pathname.endsWith('/tooltip'))
    await attempt('toggle', safe ? () => button!.click({ timeout: 2000 }) : undefined, 350)
  if (url.pathname.includes('context-menu')) {
    const target = await firstVisible(
      frame.getByText(/^(?:right.click here|right.click me|right.click to open)[.!]?$/i),
    )
    await attempt(
      'context menu',
      target ? () => target.click({ button: 'right', force: true, timeout: 2500 }) : undefined,
    )
  }
  if (url.pathname.endsWith('/tooltip') || url.pathname.includes('/tooltip/') || (!docs && keys)) {
    const target = await firstVisible(
      frame.locator(
        'button[aria-describedby],main [data-slot="tooltip-trigger"],button[data-state="closed"][class*="IconButton"],button[title]:not([type="submit"]),[data-component="Tooltip"] button',
      ),
    )
    await attempt('hover', target ? () => target.hover({ timeout: 1800 }) : undefined, 950)
  }
  if (keys && frame === page.mainFrame()) {
    for (const key of ['Control+k', 'Meta+k', '?']) await attempt(key, () => page.keyboard.press(key), 280)
  }
  await lib.dispose()
  return { samples, actions: actions.map((a) => ({ ...a, kind: area + '/' + a.kind })) }
}
async function visit(browser: Browser, task: Task, keys: boolean): Promise<{ result: Visit; links: string[] }> {
  const start = performance.now()
  const result: Visit = {
    url: task.url,
    finalUrl: task.url,
    area: task.area,
    status: 0,
    outcome: 'not visited',
    seconds: 0,
    actions: [],
    samples: [],
  }
  if (!allowedPage(task.url)) {
    result.outcome = 'login/sensitive path or unsupported origin'
    return { result, links: [] }
  }
  const context = await browser.newContext({
    locale: 'en-US',
    acceptDownloads: false,
    serviceWorkers: 'block',
    viewport: { width: 1360, height: 900 },
  })
  const page = await context.newPage()
  let interactive = false
  await context.route('**/*', async (route) => {
    const req = route.request()
    if (interactive && !['GET', 'HEAD', 'OPTIONS'].includes(req.method())) return route.abort()
    return route.continue()
  })
  let links: string[] = []
  try {
    const response = await page.goto(task.url, { waitUntil: 'domcontentloaded', timeout: 18000 })
    result.finalUrl = page.url()
    result.status = response?.status() ?? 0
    if (!allowedPage(result.finalUrl) || new URL(task.url).hostname !== new URL(result.finalUrl).hostname)
      result.outcome = 'off-site or sign-in redirect'
    else if (result.status < 200 || result.status >= 400) result.outcome = 'HTTP ' + result.status
    else {
      const url = new URL(result.finalUrl),
        docs = docsHosts.has(url.hostname)
      await page.waitForLoadState('load', { timeout: 2300 }).catch(() => undefined)
      if (docs || url.hostname.startsWith('colab.')) await page.waitForTimeout(750)
      if (/just a moment|attention required|verify you are human/i.test(await page.title())) {
        result.outcome = 'verification page'
        return { result, links }
      }
      links = await page.locator('a[href]').evaluateAll((els) => els.map((el) => (el as HTMLAnchorElement).href))
      interactive = true
      const frames = page
        .frames()
        .filter(
          (f) => f === page.mainFrame() || (docs && allowedPage(f.url()) && new URL(f.url()).origin === url.origin),
        )
      for (const frame of frames) {
        const data = await inspectFrame(page, frame, url, task.area, keys)
        result.samples.push(...data.samples)
        result.actions.push(...data.actions)
      }
      result.outcome = result.actions.some((a) => a.outcome === 'opened')
        ? 'opened' : result.actions.some((a) => a.outcome === 'visible on arrival') ? 'visible on arrival' : 'no observed overlay'
    }
  } catch (error) {
    result.outcome = error instanceof Error ? error.name : 'page error'
  } finally {
    await context.close()
    result.seconds = (performance.now() - start) / 1000
  }
  return { result, links }
}
async function main() {
  const out = resolve(process.argv[2] ?? 'artifacts/framework-ui/crawled')
  mkdirSync(out, { recursive: true })
  const config = JSON.parse(
    readFileSync(
      process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : 'scripts/harvest-urls.json',
      'utf8',
    ),
  )
  const products = process.argv.includes('--demos-only') ? [] : toTasks(config)
  const focused = process.argv.includes('--focused')
  const targets = focused ? products : [...demos.map((url) => ({ url, area: new URL(url).hostname })), ...products]
  const queue = auditQueue(targets)
  const seenShortcuts = new Set<string>()
  const browser = await chromium.launch({ headless: true })
  const results: Visit[] = []
  const started = performance.now()
  const checkpoint = () => {
    const file = join(out, 'capture.json')
    writeFileSync(
      file + '.tmp',
      JSON.stringify({
        initial: queue.initialUrls,
        discovered: queue.size,
        seconds: (performance.now() - started) / 1000,
        pages: results,
      }),
    )
    renameSync(file + '.tmp', file)
  }
  async function worker() {
    for (let task = queue.next(); task; task = queue.next()) {
      const keys = !seenShortcuts.has(task.area) || task.url.includes('/command')
      if (keys) seenShortcuts.add(task.area)
      const { result, links } = await visit(browser, task, keys)
      results.push(result)
      queue.visit(task.url, links)
      checkpoint()
      process.stdout.write([results.length, task.area, result.status, result.outcome].join(' ') + '\n')
    }
  }
  try {
    await Promise.all([worker(), worker()])
  } finally {
    await browser.close()
    checkpoint()
  }
}
if (import.meta.main) await main()
