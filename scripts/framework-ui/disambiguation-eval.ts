/** bun scripts/framework-ui/disambiguation-eval.ts model.json results.json [--pairs=4]
 * Builds baseline and prototype from the same sources without changing application files.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { build, type Plugin } from 'esbuild'

const [modelPath, reportPath] = process.argv.slice(2)
if (!modelPath || !reportPath) throw Error('Pass model and report paths')
const model = resolve(modelPath),
  weights = JSON.parse(readFileSync(model, 'utf8')).weights
if (!Array.isArray(weights) || weights.length !== 6 || !weights.every(Number.isSafeInteger))
  throw Error('Invalid weights')
const pairs = Number(process.argv.find((a) => a.startsWith('--pairs='))?.slice(8) ?? 4)
const semanticOnly = process.argv.includes('--semantic-only')
if (!Number.isInteger(pairs) || pairs < 2) throw Error('At least two opposite-order pairs are required')
const parent = resolve('.output')
mkdirSync(parent, { recursive: true })
const work = mkdtempSync(join(parent, 'framework-rule-'))
const bound =
  "import {allow} from './disambiguation-rule';const weights=" +
  JSON.stringify(weights) +
  ';export const permitted=(s,e)=>allow(s,e,weights)'
const plugin: Plugin = {
  name: 'offline-framework-rule',
  setup(builder) {
    builder.onResolve({ filter: /^wct-framework-rule$/ }, () => ({ path: 'bound', namespace: 'framework-rule' }))
    builder.onLoad({ filter: /.*/, namespace: 'framework-rule' }, () => ({
      contents: bound,
      resolveDir: resolve('scripts/framework-ui'),
    }))
    builder.onLoad({ filter: /[\\/]core[\\/]applier\.ts$/ }, (args) => {
      const source = readFileSync(args.path, 'utf8').replaceAll('\r\n', '\n')
      const where = 'if (source === CONTESTED) return\n    const translated = translate(source)'
      if (source.split(where).length !== 2) throw Error('Single-node text entry point changed')
      return {
        loader: 'ts',
        resolveDir: dirname(args.path),
        contents:
          "import {permitted} from 'wct-framework-rule'\n" +
          source.replace(
            where,
            where +
              '\n    if(translated !== undefined && !permitted(source, node.parentElement)){restoreSource(node,source);return}',
          ),
      }
    })
  },
}
type Prediction = { label: string; text: string; origin: string; result: string; changed: boolean }
type PageRun = { predictions: Prediction[]; fixtureDigest: string; microseconds: number[]; cases: number }
type Bench = { dom5000: { translateMedianMs: number }; [key: string]: unknown }
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)]!
const percentile = (vs: number[], p: number) => [...vs].sort((a, b) => a - b)[Math.ceil(vs.length * p) - 1]!
const variants = ['base', 'candidate'] as const
const bytes: Record<string, number> = {}
const pages: Record<string, PageRun> = {},
  runs: Record<string, Bench[]> = { base: [], candidate: [] }
const parse = (p: string) => JSON.parse(readFileSync(p, 'utf8'))
const start = performance.now()
try {
  for (const variant of variants) {
    const plugins = variant === 'candidate' ? [plugin] : []
    const outdir = join(work, variant)
    await build({
      entryPoints: { bench: 'scripts/bench.ts', page: 'scripts/framework-ui/disambiguation-page.ts' },
      outdir,
      outExtension: { '.js': '.mjs' },
      format: 'esm',
      target: 'es2022',
      platform: 'node',
      bundle: true,
      external: ['happy-dom'],
      plugins,
      logLevel: 'silent',
    })
    bytes[variant] = (
      await build({
        entryPoints: ['src/core/translator.ts'],
        bundle: true,
        minify: true,
        write: false,
        format: 'esm',
        target: 'es2022',
        plugins,
      })
    ).outputFiles[0]!.contents.length
    const p = join(outdir, 'cases.json')
    execFileSync(process.execPath, [join(outdir, 'page.mjs'), model, p])
    pages[variant] = parse(p)
  }
  for (let pair = 0; !semanticOnly && pair < pairs; pair++) {
    for (const variant of pair % 2 ? [...variants].reverse() : variants) {
      const buf = execFileSync(process.execPath, [join(work, variant, 'bench.mjs'), '--json'], { encoding: 'utf8' })
      runs[variant]!.push(JSON.parse(buf))
    }
  }
  const base = pages.base!,
    candidate = pages.candidate!
  const lost = candidate.predictions.filter(
    (p, i) => p.label === 'ui' && base.predictions[i]!.changed && p.result !== base.predictions[i]!.result,
  )
  const mistakes = (ps: Prediction[]) => ps.filter((p) => p.label !== 'ui' && p.changed)
  const originallyUntranslated = candidate.predictions.filter(
    (p, i) => p.label === 'ui' && !base.predictions[i]!.changed,
  )
  const falseBefore = mistakes(base.predictions),
    falseAfter = mistakes(candidate.predictions)
  const microseconds = median(candidate.microseconds)
  const sizeBytes = bytes.candidate! - bytes.base!
  const changes = runs.base!.map(
    (r, i) => runs.candidate![i]!.dom5000.translateMedianMs / r.dom5000.translateMedianMs - 1,
  )
  const delta = changes.length ? median(changes) : null
  const gates = {
    reducesFalseTranslations: falseAfter.length < falseBefore.length,
    zeroProseAndErrorMistakes: falseAfter.length === 0,
    preservedControls: !lost.length && base.fixtureDigest === candidate.fixtureDigest,
    allControlWordsTranslated: originallyUntranslated.length === 0,
    below3KB: sizeBytes < 3000,
    microseconds: microseconds < 1,
    scanBelowTwoPercent: delta === null ? null : delta < 0.02,
  }
  const rows = {
    date: new Date().toISOString(),
    seconds: (performance.now() - start) / 1000,
    sizeBytes,
    microseconds,
    microsecondsP99: percentile(candidate.microseconds, 0.99),
    delta,
    pairedChanges: changes,
    gates,
    accepted: Object.values(gates).every(Boolean),
    baseMistakes: falseBefore.length,
    remainingMistakes: falseAfter.length,
    lostControls: lost.length,
    originallyUntranslatedControls: originallyUntranslated.length,
    page: pages,
    bench: runs,
  }
  writeFileSync(reportPath, JSON.stringify(rows))
  process.stdout.write(JSON.stringify({ ...rows, page: undefined, bench: undefined }) + '\n')
} finally {
  rmSync(work, { recursive: true, force: true })
}
