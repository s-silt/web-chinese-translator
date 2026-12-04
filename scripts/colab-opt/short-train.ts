/** On Colab: bun scripts/colab-opt/short-train.ts short-model.json */
import { writeFileSync } from 'node:fs'
import { Window } from 'happy-dom'
import { layouts } from './short-layouts'
import { shortFeatures, shortWords } from './short-rule'

const win = new Window({ url: 'https://github.com/vuejs/core/issues' })
const train = layouts.filter((layout) => layout.split === 'train')
const held = layouts.filter((layout) => layout.split === 'holdout')
const families = new Set(train.map((layout) => layout.family))
if (held.some((layout) => families.has(layout.family))) throw new Error('Train and test share a layout family')
const data = train.flatMap((layout) =>
  shortWords.map((word) => {
    win.document.body.innerHTML = layout.html(word)
    const target = win.document.querySelector('[data-target]') as unknown as Element
    if (!target || target.textContent !== word) throw new Error('Invalid target: ' + layout.family)
    return { x: shortFeatures(target), y: layout.ui ? 1 : -1 }
  }),
)
const t = performance.now()
const weights: number[] = new Array(data[0]!.x.length).fill(0)
let best = weights.slice()
let bestErrors = Infinity
const score = (x: readonly number[]) => x.reduce((sum, v, i) => sum + v * weights[i]!, 0)
for (let epoch = 0; epoch < 64; epoch++) {
  for (const { x, y } of data) {
    if (y * score(x) <= 0) for (let i = 0; i < x.length; i++) weights[i] = weights[i]! + y * x[i]!
  }
  const errors = data.filter(({ x, y }) => score(x) > 0 !== y > 0).length
  if (errors < bestErrors) {
    bestErrors = errors
    best = weights.slice()
  }
}
const training = {
  words: shortWords,
  weights: best,
  trainFamilies: [...families],
  holdoutFamilies: held.map((r) => r.family),
  samples: data.length,
  trainErrors: bestErrors,
  fitMs: performance.now() - t,
}
writeFileSync(process.argv[2]!, JSON.stringify(training, null, 2))
process.stdout.write(JSON.stringify(training) + '\n')
await win.happyDOM.close()
