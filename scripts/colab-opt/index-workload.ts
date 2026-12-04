/** Entrypoint bundled once per geometry by tune-index.ts. No runtime options enter the extension. */
import { readFileSync, writeFileSync } from 'node:fs'
import { createMatcher, normalizeText } from '../../src/core/matcher'
import { detectPages } from '../../src/core/page'
import { tableEntries } from '../../src/core/table'
import type { LocaleBundle, PageKey } from '../../src/core/types'
import { zhCN } from '../../src/locales/zh-CN/index'
import { zhTW } from '../../src/locales/zh-TW/index'
import { groupTexts, type HarvestedString } from '../harvest-extract'

interface CapturedPage {
  finalUrl: string
  status: number
  redirected?: boolean
  strings: { text: string; count?: number; kind?: HarvestedString['kind'] }[]
}
interface Workload {
  pages: readonly PageKey[]
  texts: string[]
}

function mutate(text: string, seed: number): string {
  const index = (Math.imul(seed + 1, 2654435761) >>> 0) % (text.length + 1)
  const edit = ['!', 'Ω', ' ', '1', '', '$1'][seed % 6]!
  return text.slice(0, index) + edit + text.slice(index + (seed % 2))
}

function snapshot(
  bundle: LocaleBundle,
  live: readonly Workload[],
): { rows: (string | null)[]; keys: number; regex: number } {
  const matcher = createMatcher(bundle, { maxCacheSize: 0 })
  const rows: (string | null)[] = []
  let keys = 0
  let regex = 0
  for (const [page, dict] of bundle) {
    const scope: PageKey[] = page === 'common' ? ['common'] : ['common', page]
    regex += dict.regexp?.length ?? 0
    for (const table of [dict.static, dict.scoped]) {
      for (const [text] of tableEntries(table)) {
        rows.push(matcher.translate(text, scope) ?? null)
        rows.push(matcher.translateRaw(' ' + mutate(text, keys) + '\t', scope) ?? null)
        keys++
      }
    }
  }
  for (const { pages, texts } of live) {
    for (const text of texts) rows.push(matcher.translate(text, pages) ?? null)
  }
  return { rows, keys, regex }
}

const [corpus, output, verification] = process.argv.slice(2)
const captured = JSON.parse(readFileSync(corpus!, 'utf8')) as { pages: CapturedPage[] }
const live: Workload[] = captured.pages
  .filter((page) => page.status >= 200 && page.status < 300 && !page.redirected && page.strings.length)
  .map((page) => ({
    pages: detectPages(new URL(page.finalUrl)),
    texts: page.strings.flatMap(({ kind = 'text', text, count = 1 }) => {
      const parts = groupTexts({ kind, text, count }).map(normalizeText)
      return Array.from({ length: count }, () => parts).flat()
    }),
  }))
if (!live.length) throw new Error('No successful corpus pages with text')
const checks = verification ? [snapshot(zhCN, live), snapshot(zhTW, live)] : []
if (verification) writeFileSync(verification, JSON.stringify(checks.map((check) => check.rows)))
const matchers = [createMatcher(zhCN, { maxCacheSize: 0 }), createMatcher(zhTW, { maxCacheSize: 0 })]
const ops = live.reduce((sum, group) => sum + group.texts.length * matchers.length, 0)
let sink = 0
const samples: number[] = []
for (let i = 0; i < 41; i++) {
  const start = performance.now()
  for (const matcher of matchers) {
    for (const group of live) {
      for (const text of group.texts) sink += matcher.translate(text, group.pages)?.length ?? 0
    }
  }
  if (i >= 10) samples.push(performance.now() - start)
}
writeFileSync(
  output!,
  JSON.stringify({
    samples,
    ops,
    pages: live.length,
    sink,
    compared: checks.reduce((sum, row) => sum + row.rows.length, 0),
    inventory: checks.map(({ keys, regex }) => ({ keys, regex })),
  }),
)
