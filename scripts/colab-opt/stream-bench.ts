/** Compare the actual web engine from either checkout in the same Chromium and notebook fixture.
 * bun scripts/bench.ts --colab-stream [--source <checkout>] [--repeats 5]
 * Always uses the current checkout's merged Colab dictionary for both engines.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { build } from 'esbuild'
import type { DomEngine, DomEngineOptions } from '../../src/translation/dom'

const { values } = parseArgs({
  options: {
    'colab-stream': { type: 'boolean' },
    source: { type: 'string', default: '.' },
    repeats: { type: 'string', default: '5' },
  },
})
const repeats = Number(values.repeats)
if (!Number.isSafeInteger(repeats) || repeats < 1) throw new Error('repeats must be a positive integer')
const bundle = await build({
  entryPoints: [resolve(values.source, 'src/translation/dom.ts')],
  platform: 'browser',
  format: 'iife',
  globalName: 'colabBenchModule',
  bundle: true,
  write: false,
})
const loadTable = (id: string) =>
  JSON.parse(readFileSync(`public/dictionaries/zh-CN/${id}.json`, 'utf8')) as Record<string, string>
const table = { ...loadTable('common'), ...loadTable('colab') }
const bursts = 32
const statusWrites = 400
const rowWrites = 40
const html = `<!doctype html><meta charset="utf-8">
<nav><button id="initial">Open notebook</button></nav>
<main>${'<p>Visible notebook shell text.</p>'.repeat(120)}
<colab-static-output-renderer><div id="stdout"><span id="ticker">initial</span></div></colab-static-output-renderer></main>
<colab-toolbar-button id="slotted">initial</colab-toolbar-button>
<footer><button id="scan-end">Open notebook</button></footer>`

interface Measurements {
  observerMs: number[]
  timerMs: number[]
  records: number
  bodyWalks: number
  enabled: boolean
}
interface BenchWindow extends Window {
  colabBenchModule: { createDomEngine(options: DomEngineOptions): DomEngine }
  benchEngine: DomEngine
  benchProbe: Measurements
  benchDelay: (ms: number) => Promise<void>
}
const browser = await chromium.launch()
try {
  const runs = []
  for (let trial = 0; trial < repeats; trial++) {
    const page = await browser.newPage()
    try {
      await page.route('https://colab.research.google.com/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: html }),
      )
      await page.goto('https://colab.research.google.com/notebooks/stream-bench.ipynb')
      await page.addScriptTag({ content: 'globalThis.__name = fn => fn' })
      await page.evaluate(() => {
        document.querySelector('#slotted')!.attachShadow({ mode: 'open' }).innerHTML =
          '<colab-static-output-renderer><slot></slot></colab-static-output-renderer>'
        const win = window as unknown as BenchWindow
        const probe: Measurements = { observerMs: [], timerMs: [], records: 0, bodyWalks: 0, enabled: false }
        win.benchProbe = probe
        const delay = win.setTimeout.bind(win)
        win.benchDelay = (ms) => new Promise((resolve) => delay(resolve, ms))
        win.setTimeout = (callback: TimerHandler, ms?: number, ...args: unknown[]) => {
          if (typeof callback !== 'function') return delay(callback, ms, ...args)
          return delay(() => {
            if (!probe.enabled) return callback(...args)
            const start = performance.now()
            callback(...args)
            probe.timerMs.push(performance.now() - start)
          }, ms)
        }
        const NativeObserver = MutationObserver
        window.MutationObserver = class extends NativeObserver {
          constructor(callback: MutationCallback) {
            super((records, observer) => {
              if (!probe.enabled) return callback(records, observer)
              const start = performance.now()
              callback(records, observer)
              probe.observerMs.push(performance.now() - start)
              probe.records += records.length
            })
          }
        }
        const walk = document.createTreeWalker.bind(document)
        document.createTreeWalker = (...args: Parameters<typeof walk>) => {
          if (probe.enabled && args[0] === document.body) probe.bodyWalks++
          return walk(...args)
        }
      })
      await page.addScriptTag({ content: bundle.outputFiles[0]!.text })
      await page.evaluate((entries) => {
        const win = window as unknown as BenchWindow
        win.benchEngine = win.colabBenchModule.createDomEngine({
          fixedEnabled: () => true,
          autoEnabled: () => false,
          targetLanguage: () => 'zh-CN',
          translateFixed: (text) => (Object.hasOwn(entries, text) ? entries[text] : undefined),
          onAutoBatch: () => {
            throw new Error('unexpected model request')
          },
        })
        win.benchEngine.start()
      }, table)
      await page.waitForFunction(
        () =>
          document.querySelector('#initial')?.textContent === '打开笔记本' &&
          document.querySelector('#scan-end')?.textContent === '打开笔记本',
      )
      const result = await page.evaluate(
        async ({ bursts, statusWrites, rowWrites }) => {
          const win = window as unknown as BenchWindow
          const timer = document.querySelector('#ticker')!.firstChild as Text
          const slotted = document.querySelector('#slotted')!.firstChild as Text
          const stdout = document.querySelector('#stdout')!
          const nav = document.querySelector('nav')!
          win.benchProbe.enabled = true
          for (let b = 0; b < bursts; b++) {
            for (let n = 0; n < statusWrites; n++) {
              const target = n % 2 ? slotted : timer
              target.data = `epoch ${b}: ${n}`
            }
            for (let n = 0; n < rowWrites; n++) {
              const line = document.createElement('span')
              line.textContent = 'loss: ' + n
              stdout.append(line)
              if (stdout.childElementCount > 16) stdout.children[1]!.remove()
            }
            if (b === bursts - 1) {
              const button = document.createElement('button')
              button.textContent = 'Change runtime type'
              nav.append(button)
            }
            await win.benchDelay(16)
          }
          return { finalTicker: timer.data, finalSlotted: slotted.data, logRows: stdout.childElementCount - 1 }
        },
        { bursts, statusWrites, rowWrites },
      )
      await page.waitForFunction(
        () => document.querySelector('nav button:last-child')?.textContent === '更改运行时类型',
      )
      const sample = await page.evaluate(() => {
        const win = window as unknown as BenchWindow
        win.benchProbe.enabled = false
        win.benchEngine.dispose()
        return { ...win.benchProbe, restored: document.querySelector('nav button:last-child')?.textContent }
      })
      if (
        result.logRows !== 15 ||
        result.finalTicker !== `epoch ${bursts - 1}: ${statusWrites - 2}` ||
        result.finalSlotted !== `epoch ${bursts - 1}: ${statusWrites - 1}` ||
        sample.restored !== 'Change runtime type'
      ) {
        throw new Error('incomplete stream or failed toolbar restoration')
      }
      const sum = (samples: readonly number[]) => samples.reduce((a, b) => a + b, 0)
      runs.push({
        ...result,
        ...sample,
        totalObserverMs: sum(sample.observerMs),
        totalTimerMs: sum(sample.timerMs),
        totalEngineMs: sum(sample.observerMs) + sum(sample.timerMs),
      })
    } finally {
      await page.close()
    }
  }
  process.stdout.write(
    JSON.stringify(
      {
        chromium: browser.version(),
        dictionaryKeys: Object.keys(table).length,
        fixtureUrl: 'https://colab.research.google.com/notebooks/stream-bench.ipynb',
        bursts,
        statusWrites,
        rowWrites,
        runs,
      },
      null,
      2,
    ) + '\n',
  )
} finally {
  await browser.close()
}
