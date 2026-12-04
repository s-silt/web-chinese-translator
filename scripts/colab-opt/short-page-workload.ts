/** Private worker for short-eval.ts (source and prototype are built in isolation). */
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Window } from 'happy-dom'
import { createTranslator } from '../../src/core/translator'
import { createMatcher } from '../../src/core/matcher'
import { zhCN } from '../../src/locales/zh-CN/index'
import { layouts } from './short-layouts'
import { classifyShort, shortWords } from './short-rule'

class SilentObserver {
  observe() {}
  disconnect() {}
  takeRecords(): MutationRecord[] {
    return []
  }
}
const [model, out] = process.argv.slice(2)
const weights = JSON.parse(readFileSync(model!, 'utf8')).weights as number[]
Object.defineProperty(globalThis, 'MutationObserver', { value: SilentObserver, configurable: true })
const win = new Window({ url: 'https://github.com/vuejs/core/issues' })
const doc = win.document as unknown as Document
const host = {
  document: doc,
  location: win.location as unknown as Location,
  MutationObserver: SilentObserver as unknown as typeof MutationObserver,
  performance,
}
const matcher = createMatcher(zhCN)
const cases = layouts
  .filter((row) => row.split === 'holdout')
  .flatMap((row) => shortWords.map((word) => ({ family: row.family, word, ui: row.ui, html: row.html(word) })))
doc.body.innerHTML = cases.map((c) => '<section>' + c.html + '</section>').join('')
const elements = [...doc.querySelectorAll('[data-target]')]
if (cases.length !== elements.length) throw new Error('Every layout needs one target')
const measures: number[] = []
let sink = 0
for (let round = 0; round < 21; round++) {
  const start = performance.now()
  for (let i = 0; i < 30; i++) for (const el of elements) sink += Number(classifyShort(el, weights))
  if (round >= 5) measures.push(((performance.now() - start) * 1000) / (30 * elements.length))
}
const translator = createTranslator({ matcher, host })
translator.start()
const predictions = cases.map(({ family, ui, word }, i) => ({
  family,
  ui,
  word,
  translated: elements[i]!.textContent !== word,
  result: elements[i]!.textContent,
}))
translator.stop()
const fixture = readFileSync('tests/e2e/fixtures/issues.html', 'utf8')
const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(fixture)?.[1]
if (!body) throw new Error('Issues fixture lacks a body')
doc.body.innerHTML = body
const existing = createTranslator({ matcher, host })
existing.start()
const fixtureDigest = createHash('sha256').update(doc.body.innerHTML).digest('hex')
existing.stop()
doc.body.innerHTML = body + cases.map((c) => '<section>' + c.html + '</section>').join('')
const scanMs: number[] = []
for (let i = 0; i < 15; i++) {
  const run = createTranslator({ matcher, host })
  const t = performance.now()
  run.start()
  if (i >= 4) scanMs.push(performance.now() - t)
  run.stop()
}
writeFileSync(out!, JSON.stringify({ predictions, microseconds: measures, scanMs, sink, fixtureDigest }))
await win.happyDOM.close()
