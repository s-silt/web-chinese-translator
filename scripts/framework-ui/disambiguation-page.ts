/** DOM replay for disambiguation-eval.ts. Raw snapshots come from Headless Chromium. */
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Window } from 'happy-dom'
import { createMatcher } from '../../src/core/matcher'
import { createTranslator } from '../../src/core/translator'
import { zhCN } from '../../src/locales/zh-CN'
import { allow, words } from './disambiguation-rule'
import type { Sample, Shape } from './crawler-observe'

class Observer {
  observe() {}
  disconnect() {}
  takeRecords(): MutationRecord[] {
    return []
  }
}
const [modelPath, out] = process.argv.slice(2)
const model = JSON.parse(readFileSync(modelPath!, 'utf8')) as {
  weights: number[]
  holdout: (Sample & { url: string })[]
}
const window = new Window({ url: 'https://github.com/vuejs/core/issues' })
const doc = window.document as unknown as Document
const host = {
  document: doc,
  location: window.location as unknown as Location,
  MutationObserver: Observer as unknown as typeof MutationObserver,
  performance,
}
Object.defineProperty(globalThis, 'MutationObserver', { value: Observer, configurable: true })
const matcher = createMatcher(zhCN)
type Case = { label: Sample['label']; text: string; origin: string; el: Element }
const cases: Case[] = []
function add(shape: Shape, text: string, label: Sample['label'], origin: string) {
  const wrap = doc.createElement('section')
  let ancestor: Element = wrap
  for (const node of shape.ancestors.slice(0, 4).toReversed()) {
    // Reconstruct semantic features only. Source markup and URL attributes are never replayed.
    const name = /^[a-z][a-z0-9-]*$/.test(node.tag) ? node.tag : 'span'
    const el = doc.createElement(name)
    if (node.role) el.setAttribute('role', node.role)
    if (node.aria) el.setAttribute('aria-expanded', 'false')
    if (name === 'a') el.setAttribute('href', '#')
    ancestor.appendChild(el)
    ancestor = el
  }
  ancestor.textContent = text
  if (shape.sibling) ancestor.parentElement?.appendChild(doc.createElement('span'))
  if (shape.neighborWords)
    ancestor.parentNode?.insertBefore(doc.createTextNode('word '.repeat(Math.min(15, shape.neighborWords))), ancestor)
  doc.body.appendChild(wrap)
  cases.push({ label, text, origin, el: ancestor })
}
const unique = new Set<string>()
for (const r of model.holdout) {
  const key = JSON.stringify([r.label, r.shape])
  if (unique.has(key)) continue
  unique.add(key)
  for (const word of words) add(r.shape, word, r.label, 'projected')
}
const snapshotCases = cases.length
for (const word of words) {
  for (const [tag, role, text, label, split] of [
    ['p', '', 'You can ' + word + ' the selected option.', 'prose', false],
    ['div', 'alert', 'Error: ' + word + ' is unavailable.', 'error', false],
    ['div', 'alert', word, 'error', true],
    ['p', '', word, 'prose', true],
    ['button', '', word, 'ui', false],
    ['span', 'menuitem', word, 'ui', false],
  ] as const) {
    const shape: Shape = {
      ancestors: split
        ? [
            { tag: 'em', role: '', aria: false },
            { tag, role, aria: false },
          ]
        : [{ tag, role, aria: false }],
      words: text.split(' ').length,
      punct: text.endsWith('.'),
      neighborWords: split ? 4 : 0,
      sibling: false,
    }
    add(shape, text, label, 'explicit adversarial')
  }
}
let sink = 0
const us: number[] = []
for (let round = 0; round < 14; round++) {
  const start = performance.now()
  for (let j = 0; j < 5; j++) for (const c of cases) sink += Number(allow(c.text, c.el, model.weights))
  if (round > 3) us.push(((performance.now() - start) * 1000) / (5 * cases.length))
}
const translator = createTranslator({ matcher, host })
translator.start()
const predictions = cases.map(({ label, text, origin, el }) => ({
  label,
  text,
  origin,
  result: el.textContent ?? '',
  changed: text !== el.textContent,
}))
translator.stop()
const fixture = readFileSync('tests/e2e/fixtures/issues.html', 'utf8').match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1]
if (!fixture) throw Error('Missing canonical issues fixture')
doc.body.innerHTML = fixture
const existing = createTranslator({ matcher, host })
existing.start()
const fixtureDigest = createHash('sha256').update(doc.body.innerHTML).digest('hex')
existing.stop()
writeFileSync(out!, JSON.stringify({ predictions, fixtureDigest, microseconds: us, cases: snapshotCases, sink }))
await window.happyDOM.close()
