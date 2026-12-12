import { Window } from 'happy-dom'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createMatcher } from '../src/core/matcher'
import { createTranslator, type TranslatorHost } from '../src/core/translator'
import { spaceDigits, stripLocalZone } from '../src/core/time-text'
import { patternKey } from '../src/core/inline-key'
import type { PageKey } from '../src/core/types'
import { zhCN } from '../src/locales/zh-CN/index'
import { zhTW } from '../src/locales/zh-TW/index'

interface SuiteResult {
  readonly name: string
  readonly opsPerBatch: number
  readonly iterations: number
  readonly medianMs: number
  readonly minMs: number
  readonly p95Ms: number
  readonly p99Ms: number
  readonly opsPerSec: number
}

interface BenchReport {
  readonly timestamp: string
  readonly runtime: string
  readonly init: {
    readonly zhCnInitMs: number
    readonly zhTwInitMs: number
    readonly totalInitMs: number
    readonly heapUsedDeltaMb: number
    readonly rssDeltaMb: number
  }
  readonly throughput: readonly SuiteResult[]
  readonly dom5000: {
    readonly totalNodes: number
    readonly textNodes: number
    readonly translatedCount: number
    readonly translateMedianMs: number
    readonly translateMinMs: number
    readonly restoreMedianMs: number
    readonly restoreMinMs: number
    readonly totalCycleMedianMs: number
  }
}

const bunRuntime = (globalThis as { Bun?: { version?: string; gc?: (force?: boolean) => void } }).Bun

const SCOPE: readonly PageKey[] = ['common', 'repository', 'issues']
const BATCH_SIZE = 10_000
const WARMUP_ITERS = 3
const MEASURE_ITERS = process.argv.includes('--tails') ? 101 : 9

function percentile(sorted: readonly number[], p: number): number {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))
  return sorted[idx]!
}

function measureBatch(name: string, opsPerBatch: number, fn: () => void, iterations = MEASURE_ITERS): SuiteResult {
  for (let i = 0; i < WARMUP_ITERS; i++) fn()
  const samples: number[] = []
  for (let i = 0; i < iterations; i++) {
    const start = performance.now()
    fn()
    samples.push(performance.now() - start)
  }
  const sorted = [...samples].sort((a, b) => a - b)
  const medianMs = percentile(sorted, 0.5)
  const minMs = sorted[0]!
  const p95Ms = percentile(sorted, 0.95)
  const opsPerSec = medianMs > 0 ? Math.round((opsPerBatch / medianMs) * 1000) : Infinity
  return {
    name,
    opsPerBatch,
    iterations,
    medianMs: Number(medianMs.toFixed(3)),
    minMs: Number(minMs.toFixed(3)),
    p95Ms: Number(p95Ms.toFixed(3)),
    p99Ms: Number(percentile(sorted, 0.99).toFixed(3)),
    opsPerSec,
  }
}

function buildNonMatchingInputs(count: number): string[] {
  const stems = [
    'Fix memory leak in reactive effect scope cleanup',
    'chore(deps): update dependency typescript to v5.9',
    'feat(compiler): support custom directive modifiers',
    'Refactor virtual DOM hydration mismatch handler',
    'const result = await fetchPayload(requestId)',
    'export function computeDigest(buffer: Uint8Array)',
    'Add comprehensive edge case tests for parser',
    'Investigate intermittent timeout during CI workflow',
    'Optimize cache eviction loop in storage adapter',
    'Update internal architecture documentation notes',
  ]
  const out: string[] = new Array(count)
  for (let i = 0; i < count; i++) {
    out[i] = `${stems[i % stems.length]!} [id=${i}]`
  }
  return out
}

function buildExactInputs(count: number): string[] {
  const pool: string[] = [
    'Issues',
    'Pull requests',
    'Actions',
    'Projects',
    'Security',
    'Insights',
    'Settings',
    'Code',
    'Open',
    'Closed',
    'Filters',
    'Labels',
    'Milestones',
    'New issue',
    'Assignees',
    'Author',
    'Sort',
    'Clear current search query, filters, and sorts',
    'No results matched your search.',
    'Comments',
  ]
  const out: string[] = new Array(count)
  for (let i = 0; i < count; i++) out[i] = pool[i % pool.length]!
  return out
}

function buildRegexInputs(count: number): string[] {
  const templates = [
    (i: number) => `${(i % 200) + 2} comments`,
    (i: number) => `Updated ${(i % 59) + 1} minutes ago`,
    (i: number) => `Showing ${(i % 50) + 1} of ${(i % 50) + 60}`,
    (i: number) => `#${1000 + i} opened on Oct ${(i % 28) + 1}, 2026 by octocat${i % 10}`,
    (i: number) => `${(i % 90) + 2} days ago`,
    (i: number) => `${(i % 20) + 1} of ${(i % 20) + 25} tasks`,
    (i: number) => `Linked ${(i % 12) + 2} pull requests`,
    (i: number) => `Compare ${(i % 30) + 2} commits`,
  ]
  const out: string[] = new Array(count)
  for (let i = 0; i < count; i++) out[i] = templates[i % templates.length]!(i)
  return out
}

function buildTimeAndInlineInputs(count: number): {
  readonly times: string[]
  readonly inlineKeys: string[]
} {
  const times: string[] = new Array(count)
  const inlineKeys: string[] = new Array(count)
  const timeFixtures = [
    '2026年10月26日 GMT+8 15:06',
    '3天前',
    '2026年1月5日 下午3:06 [GMT+8]',
    '12小时前',
    '2026年7月15日 UTC 08:30',
  ]
  const inlineFixtures = [
    patternKey('View {} or {}'),
    patternKey('Search {} across all of GitHub'),
    patternKey('Fixed {} via pull request #12'),
    patternKey('Updated {} by {}'),
    patternKey('Assigned to {} on {}'),
  ]
  for (let i = 0; i < count; i++) {
    times[i] = timeFixtures[i % timeFixtures.length]!
    inlineKeys[i] = inlineFixtures[i % inlineFixtures.length]!
  }
  return { times, inlineKeys }
}

function buildSyntheticGitHubDomHtml(): string {
  const rows: string[] = []
  // ~21 nodes per row * 240 rows => ~5,040 DOM nodes
  for (let i = 0; i < 240; i++) {
    rows.push(`<li class="Box-row js-issue-row" id="issue_${i}">
      <a class="Link--primary" href="/vuejs/core/issues/${i}" data-hovercard-type="issue">Fix memory leak in component ${i}</a>
      <span class="opened-by">#${i} opened <relative-time datetime="2026-01-01T00:00:00Z">Jan 1</relative-time> by <a class="Link--muted" data-hovercard-type="user" href="/u${i}">user${i}</a></span>
      <span class="Counter" title="Comments">${(i % 15) + 1}</span>
      <button type="button" class="btn-octicon" aria-label="Copy">Open</button>
      <span class="text-small">Updated <!-- -->${(i % 10) + 1}<!-- --> days ago</span>
      <span class="shortcut-hint">Press <kbd>C</kbd> to open Copilot</span>
      ${
        i % 8 === 0
          ? `<div class="comment-body"><p>User comment ${i}</p><div class="js-suggested-changes-blob"><div class="blob-header"><span>Suggested change</span><button type="button">Commit suggestion</button></div><div class="blob-wrapper"><span class="blob-code-inner">Open</span></div></div></div>`
          : ''
      }
    </li>`)
  }
  return `<main><div class="Box-header"><h3>Filters</h3><a href="/vuejs/core/labels">Labels</a><a href="/vuejs/core/milestones">Milestones</a><button type="button">New issue</button></div><ul class="js-navigation-container">${rows.join('')}</ul></main>`
}

class IdleObserver {
  constructor(_cb: MutationCallback) {}
  observe(): void {}
  disconnect(): void {}
  takeRecords(): MutationRecord[] {
    return []
  }
}

function countDomNodes(doc: Document): { totalNodes: number; textNodes: number } {
  let totalNodes = 0
  let textNodes = 0
  const walker = doc.createTreeWalker(doc.body, 0x1 | 0x4)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    totalNodes += 1
    if (node.nodeType === 3) textNodes += 1
  }
  return { totalNodes, textNodes }
}

function runBench(): BenchReport {
  bunRuntime?.gc?.(true)
  const usageBefore = process.memoryUsage()

  const t0 = performance.now()
  const matcherCN = createMatcher(zhCN, { maxCacheSize: 0 })
  matcherCN.translate('Issues', SCOPE)
  const t1 = performance.now()
  const matcherTW = createMatcher(zhTW, { maxCacheSize: 0 })
  matcherTW.translate('Issues', SCOPE)
  const t2 = performance.now()
  const usageAfter = process.memoryUsage()

  // Also create default cached matcher for cached benchmark comparison
  const cachedMatcher = createMatcher(zhCN)

  const nonMatching = buildNonMatchingInputs(BATCH_SIZE)
  const exactInputs = buildExactInputs(BATCH_SIZE)
  const regexInputs = buildRegexInputs(BATCH_SIZE)
  const { times, inlineKeys } = buildTimeAndInlineInputs(BATCH_SIZE)
  const sampleTimeMs = Date.parse('2026-10-26T15:06:00+08:00')

  // Warm sink to prevent dead-code elimination
  let sink = 0
  const consume = (v: string | undefined): void => {
    if (v !== undefined) sink += v.length
  }

  const throughput: SuiteResult[] = [
    measureBatch('Worst-case non-matching prose (uncached 10k)', BATCH_SIZE, () => {
      for (let i = 0; i < BATCH_SIZE; i++) consume(matcherCN.translate(nonMatching[i]!, SCOPE))
    }),
    measureBatch('Exact static/scoped hits (uncached 10k)', BATCH_SIZE, () => {
      for (let i = 0; i < BATCH_SIZE; i++) consume(matcherCN.translate(exactInputs[i]!, SCOPE))
    }),
    measureBatch('Exact static/scoped hits (cached 10k)', BATCH_SIZE, () => {
      for (let i = 0; i < BATCH_SIZE; i++) consume(cachedMatcher.translate(exactInputs[i]!, SCOPE))
    }),
    measureBatch('Regex-heavy dynamic strings (uncached 10k)', BATCH_SIZE, () => {
      for (let i = 0; i < BATCH_SIZE; i++) consume(matcherCN.translate(regexInputs[i]!, SCOPE))
    }),
    measureBatch('Time-text + inline-key matching (10k)', BATCH_SIZE, () => {
      for (let i = 0; i < BATCH_SIZE; i++) {
        consume(spaceDigits(stripLocalZone(times[i]!, sampleTimeMs)))
        consume(matcherCN.translateInline(inlineKeys[i]!, SCOPE))
      }
    }),
  ]

  // Verify sink used
  if (sink < 0) process.stderr.write(String(sink))

  // 5,000-node DOM translate + restore cycle
  const html = buildSyntheticGitHubDomHtml()
  const win = new Window({ url: 'https://github.com/vuejs/core/issues' })
  win.document.title = 'Issues · vuejs/core'
  win.document.body.innerHTML = html
  const counts = countDomNodes(win.document as unknown as Document)

  const host: TranslatorHost = {
    document: win.document as unknown as Document,
    location: win.location as unknown as Location,
    MutationObserver: IdleObserver as unknown as typeof MutationObserver,
    performance: { now: () => performance.now() },
  }
  const g = globalThis as unknown as { MutationObserver?: typeof MutationObserver }
  const prevMo = g.MutationObserver
  g.MutationObserver = IdleObserver as unknown as typeof MutationObserver

  const domMatcher = createMatcher(zhCN)
  const translateSamples: number[] = []
  const restoreSamples: number[] = []
  let translatedCount = 0

  for (let i = 0; i < 7; i++) {
    const translator = createTranslator({ matcher: domMatcher, host })
    const s0 = performance.now()
    translator.start()
    const s1 = performance.now()
    if (i === 0) translatedCount = translator.translatedCount()
    const r0 = performance.now()
    translator.stop()
    const r1 = performance.now()
    if (i >= 2) {
      translateSamples.push(s1 - s0)
      restoreSamples.push(r1 - r0)
    }
  }

  if (prevMo === undefined) delete g.MutationObserver
  else g.MutationObserver = prevMo

  // Keep reference to matcherTW so it isn't GC'd early before heap measurement
  if (!matcherTW.hasLabels()) process.stderr.write('unexpected')

  const tSorted = [...translateSamples].sort((a, b) => a - b)
  const rSorted = [...restoreSamples].sort((a, b) => a - b)
  const translateMedianMs = percentile(tSorted, 0.5)
  const restoreMedianMs = percentile(rSorted, 0.5)

  return {
    timestamp: new Date().toISOString(),
    runtime: bunRuntime?.version ? `Bun ${bunRuntime.version}` : process.version,
    init: {
      zhCnInitMs: Number((t1 - t0).toFixed(3)),
      zhTwInitMs: Number((t2 - t1).toFixed(3)),
      totalInitMs: Number((t2 - t0).toFixed(3)),
      heapUsedDeltaMb: Number(((usageAfter.heapUsed - usageBefore.heapUsed) / (1024 * 1024)).toFixed(2)),
      rssDeltaMb: Number(((usageAfter.rss - usageBefore.rss) / (1024 * 1024)).toFixed(2)),
    },
    throughput,
    dom5000: {
      totalNodes: counts.totalNodes,
      textNodes: counts.textNodes,
      translatedCount,
      translateMedianMs: Number(translateMedianMs.toFixed(3)),
      translateMinMs: Number(tSorted[0]!.toFixed(3)),
      restoreMedianMs: Number(restoreMedianMs.toFixed(3)),
      restoreMinMs: Number(rSorted[0]!.toFixed(3)),
      totalCycleMedianMs: Number((translateMedianMs + restoreMedianMs).toFixed(3)),
    },
  }
}

function printBench(report: BenchReport): void {
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    return
  }
  process.stdout.write(`=== Benchmark (${report.runtime}, ${report.timestamp}) ===\n`)
  process.stdout.write(
    `Init: zh-CN ${report.init.zhCnInitMs}ms | zh-TW ${report.init.zhTwInitMs}ms | Total ${report.init.totalInitMs}ms | Heap Δ ${report.init.heapUsedDeltaMb} MB | RSS Δ ${report.init.rssDeltaMb} MB\n\n`,
  )
  process.stdout.write(
    '| Suite | Median (ms / 10k) | Min (ms) | p95 (ms) | p99 (ms) | Throughput (ops/sec) |\n|---|---:|---:|---:|---:|---:|\n',
  )
  for (const s of report.throughput) {
    process.stdout.write(
      `| ${s.name} | ${s.medianMs} | ${s.minMs} | ${s.p95Ms} | ${s.p99Ms} | ${s.opsPerSec.toLocaleString('en-US')} |\n`,
    )
  }
  process.stdout.write(
    `\n5,000-Node DOM (${report.dom5000.totalNodes} nodes, ${report.dom5000.textNodes} text nodes, ${report.dom5000.translatedCount} translated): Translate ${report.dom5000.translateMedianMs}ms (min ${report.dom5000.translateMinMs}ms) + Restore ${report.dom5000.restoreMedianMs}ms (min ${report.dom5000.restoreMinMs}ms) = ${report.dom5000.totalCycleMedianMs}ms\n`,
  )
}

if (process.argv.includes('--colab-stream') || process.argv.includes('--modal')) {
  // Playwright uses native Node pipes for Chromium, including on Windows ARM.
  const entry = process.argv.includes('--modal') ? './framework-ui/modal-bench.ts' : './colab-opt/stream-bench.ts'
  const script = fileURLToPath(new URL(entry, import.meta.url))
  const child = spawnSync('node', ['--import', 'tsx', script, ...process.argv.slice(2)], { stdio: 'inherit' })
  if (child.error) throw child.error
  process.exitCode = child.status ?? 1
} else printBench(runBench())
