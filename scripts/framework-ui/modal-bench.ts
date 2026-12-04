/** bun scripts/bench.ts --modal [--source <checkout>] [--runs 7] */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { build } from 'esbuild'
import type { measureMount } from './modal-workload'

const { values } = parseArgs({ options: { modal: { type: 'boolean' }, source: { type: 'string', default: '.' },
  runs: { type: 'string', default: '7' }, json: { type: 'boolean' } } })
const runs = Number(values.runs)
if (!Number.isSafeInteger(runs) || runs < 1) throw new Error('--runs must be positive')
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
const bundled = await build({ stdin: { contents: modules, resolveDir: source }, bundle: true, write: false,
  platform: 'browser', format: 'iife', globalName: 'modalExperiment' })
const read = (file: string) => JSON.parse(readFileSync(resolve(source, 'public/dictionaries/zh-CN', file), 'utf8')) as Record<string, string>
const table = { ...read('common.json'), ...read('huggingface.json') }
interface BenchWindow extends Window {
  modalExperiment: { start(kind: string, table: Record<string, string>): Record<string, string>; measureMount: typeof measureMount }
}
const browser = await chromium.launch()
try {
  const results = []
  for (const engine of ['github', 'fixed']) {
    const page = await browser.newPage()
    try {
      const url = engine === 'github' ? 'https://github.com/example/project/issues' : 'https://huggingface.co/settings'
      await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><nav><button id="boot">Cancel</button></nav>' }))
      await page.goto(url)
      await page.addScriptTag({ content: bundled.outputFiles[0]!.text })
      const expected = await page.evaluate(({ engine, table }) => (window as unknown as BenchWindow).modalExperiment.start(engine, table), { engine, table })
      if (!expected.Cancel || !expected.Close) throw new Error('Missing fixture dictionary entries')
      await page.waitForFunction(value => document.querySelector('#boot')?.textContent === value, expected.Cancel)
      for (const shape of ['dialog', 'command'] as const) {
        const samples = []
        for (let i = 0; i < runs; i++) {
          samples.push(await page.evaluate(({ shape, expected }) =>
            (window as unknown as BenchWindow).modalExperiment.measureMount(shape, 320, expected), { shape, expected }))
        }
        const times = samples.map(s => s.readyMs).sort((a, b) => a - b)
        const at = (q: number) => times[Math.ceil(q * times.length) - 1]!
        results.push({ engine, shape, p50Ms: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99),
          firstFrameHits: samples.filter(s => s.translatedAtFirstFrame).length, samples })
      }
    } finally {
      await page.close()
    }
  }
  process.stdout.write(JSON.stringify({ chromium: browser.version(), runs, backlog: 320, results }, null, 2) + '\n')
} finally {
  await browser.close()
}
