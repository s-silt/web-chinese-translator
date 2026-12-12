/** bun scripts/bench.ts --modal [--source <checkout>] [--runs 7] [--warmup 2] */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { build } from 'esbuild'
import type { measureMount } from './modal-workload'

const { values } = parseArgs({
  options: {
    modal: { type: 'boolean' },
    source: { type: 'string', default: '.' },
    runs: { type: 'string', default: '7' },
    warmup: { type: 'string', default: '2' },
    json: { type: 'boolean' },
  },
})
const runs = Number(values.runs)
if (!Number.isSafeInteger(runs) || runs < 1) throw new Error('--runs must be positive')
const warmup = Number(values.warmup)
if (!Number.isSafeInteger(warmup) || warmup < 0) throw new Error('--warmup must be a non-negative integer')
const backlog = 320
// Gate: steady-state median plus a physical first-frame budget. p95/p99/max stay reported as observations.
const P50_BUDGET_MS = 6
const FRAME_BUDGET_MS = 1000 / 60
const source = resolve(values.source)
const modulePath = (file: string) => JSON.stringify(resolve(source, file).replaceAll('\\', '/'))
const workload = JSON.stringify(resolve(import.meta.dirname, 'modal-workload.ts').replaceAll('\\', '/'))
const modules = [
  'import { createMatcher } from ' + modulePath('src/core/matcher.ts'),
  'import { createTranslator } from ' + modulePath('src/core/translator.ts'),
  'import { zhCN } from ' + modulePath('src/locales/zh-CN/index.ts'),
  'import { createDomEngine } from ' + modulePath('src/translation/dom.ts'),
  'export { measureMount } from ' + workload,
  'export function start(kind, table) {',
  ' const matcher = createMatcher(zhCN)',
  ' const core = kind === "github"',
  ' const engine = core ? createTranslator({ matcher, host: window }) : createDomEngine({',
  '   fixedEnabled: () => true, autoEnabled: () => false, targetLanguage: () => "zh-CN",',
  '   translateFixed: text => Object.hasOwn(table, text) ? table[text] : undefined,',
  '   onAutoBatch: () => { throw new Error("Unexpected model request") } })',
  ' engine.start()',
  ' return Object.fromEntries(["Cancel","Close"].map(key => [key,core ? matcher.translate(key,engine.pages) : table[key]]))',
  '}',
].join('\n')
const bundled = await build({
  stdin: { contents: modules, resolveDir: source },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  globalName: 'modalExperiment',
})
const read = (file: string) =>
  JSON.parse(readFileSync(resolve(source, 'public/dictionaries/zh-CN', file), 'utf8')) as Record<string, string>
const table = { ...read('common.json'), ...read('huggingface.json') }
interface BenchWindow extends Window {
  modalExperiment: {
    start(kind: string, table: Record<string, string>): Record<string, string>
    measureMount: typeof measureMount
  }
}
const browser = await chromium.launch()
try {
  const results = []
  for (const engine of ['github', 'fixed']) {
    const page = await browser.newPage()
    try {
      const url = engine === 'github' ? 'https://github.com/example/project/issues' : 'https://huggingface.co/settings'
      await page.route(url, (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><nav><button id="boot">Cancel</button></nav>',
        }),
      )
      await page.goto(url)
      await page.addScriptTag({ content: bundled.outputFiles[0]!.text })
      const expected = await page.evaluate(
        ({ engine, table }) => (window as unknown as BenchWindow).modalExperiment.start(engine, table),
        { engine, table },
      )
      if (!expected.Cancel || !expected.Close) throw new Error('Missing fixture dictionary entries')
      await page.waitForFunction((value) => document.querySelector('#boot')?.textContent === value, expected.Cancel)
      for (const shape of ['dialog', 'command'] as const) {
        const mount = () =>
          page.evaluate(
            ({ shape, backlog, expected }) =>
              (window as unknown as BenchWindow).modalExperiment.measureMount(shape, backlog, expected),
            { shape, backlog, expected },
          )
        // Warmup mounts fully restore (section removed) and are excluded from the statistics.
        for (let i = 0; i < warmup; i++) await mount()
        const samples = []
        for (let i = 0; i < runs; i++) samples.push(await mount())
        const times = samples.map((s) => s.readyMs).sort((a, b) => a - b)
        const at = (q: number) => times[Math.ceil(q * times.length) - 1]!
        // A hit: every control translated before the first painted frame, with the translation itself finished inside
        // one frame budget. firstFrameMs (wait until the next vsync) stays in the samples as a raw observation.
        const firstFrameHits = samples.filter(
          (s) =>
            s.translatedAtFirstFrame &&
            s.readyMs <= FRAME_BUDGET_MS &&
            s.controlsTranslated === 4 &&
            s.backgroundTranslated === backlog,
        ).length
        results.push({
          engine,
          shape,
          p50Ms: at(0.5),
          p95Ms: at(0.95),
          p99Ms: at(0.99),
          maxMs: times.at(-1)!,
          firstFrameHits,
          samples,
        })
      }
    } finally {
      await page.close()
    }
  }
  process.stdout.write(JSON.stringify({ chromium: browser.version(), runs, warmup, backlog, results }, null, 2) + '\n')
  const failures = results.flatMap((r) => [
    ...(r.p50Ms > P50_BUDGET_MS ? [`${r.engine}/${r.shape}: p50 ${r.p50Ms.toFixed(3)}ms > ${P50_BUDGET_MS}ms`] : []),
    ...(r.firstFrameHits < runs ? [`${r.engine}/${r.shape}: first-frame ${r.firstFrameHits}/${runs}`] : []),
  ])
  const hits = results.reduce((n, r) => n + r.firstFrameHits, 0)
  process.stdout.write(
    '\n| Scenario | p50 (ms) | p95 (ms) | p99 (ms) | max (ms) | First frame |\n|---|---:|---:|---:|---:|---:|\n',
  )
  for (const r of results)
    process.stdout.write(
      `| ${r.engine}/${r.shape} | ${r.p50Ms.toFixed(3)} | ${r.p95Ms.toFixed(3)} | ${r.p99Ms.toFixed(3)} | ${r.maxMs.toFixed(3)} | ${r.firstFrameHits}/${runs} |\n`,
    )
  process.stdout.write(
    `\nGate: p50 <= ${P50_BUDGET_MS}ms per scenario, first frame <= ${FRAME_BUDGET_MS.toFixed(2)}ms: ${hits}/${results.length * runs}\n`,
  )
  if (failures.length) {
    process.stderr.write('Modal latency gate failed:\n' + failures.map((f) => '  ' + f + '\n').join(''))
    process.exitCode = 1
  }
} finally {
  await browser.close()
}
