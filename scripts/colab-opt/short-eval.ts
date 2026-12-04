/**
 * Local acceptance of the cloud-trained short-word model:
 * bun scripts/colab-opt/short-eval.ts short-model.json report.json
 * The candidate is injected into an isolated build of the real text applier, never the working tree.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import esbuild from 'esbuild'

interface Prediction {
  family: string
  ui: boolean
  word: string
  translated: boolean
  result: string
}
interface PageResult {
  predictions: Prediction[]
  microseconds: number[]
  scanMs: number[]
  fixtureDigest: string
}
interface BenchResult {
  dom5000: { translateMedianMs: number; totalNodes: number; translatedCount: number }
}

const [modelPath, reportPath] = process.argv.slice(2)
if (!modelPath || !reportPath) throw new Error('Usage: bun scripts/colab-opt/short-eval.ts model.json report.json')
const model = resolve(modelPath)
const { weights } = JSON.parse(readFileSync(model, 'utf8')) as { weights: number[] }
if (weights.length !== 9 || !weights.every(Number.isFinite)) throw new Error('Invalid trained weights')
const boundGuard =
  "import { allowShort } from './short-rule'; const weights = " +
  JSON.stringify(weights) +
  '; export const allow = (text, element) => allowShort(text, element, weights);'
const standaloneBytes = esbuild.buildSync({
  stdin: { contents: boundGuard, resolveDir: resolve('scripts/colab-opt') },
  bundle: true,
  minify: true,
  write: false,
  format: 'esm',
  target: 'es2022',
}).outputFiles[0]!.contents.length
const inject: esbuild.Plugin = {
  name: 'experimental-short-word-guard',
  setup(build) {
    build.onResolve({ filter: /^wct-experimental-short-guard$/ }, () => ({ path: 'bound', namespace: 'short-guard' }))
    build.onLoad({ filter: /.*/, namespace: 'short-guard' }, () => ({
      contents: boundGuard,
      resolveDir: resolve('scripts/colab-opt'),
    }))
    build.onLoad({ filter: /[\\/]core[\\/]applier\.ts$/ }, (args) => {
      const source = readFileSync(args.path, 'utf8').replaceAll('\r\n', '\n')
      const needle = 'if (source === CONTESTED) return\n    const translated = translate(source)'
      if (source.split(needle).length !== 2) throw new Error('Single-node text entry point changed')
      return {
        loader: 'ts',
        resolveDir: dirname(args.path),
        contents:
          "import {allow} from 'wct-experimental-short-guard'\n" +
          source.replace(
            needle,
            needle +
              '\n    if (translated !== undefined && !allow(source, node.parentElement)) { restoreSource(node, source); return }',
          ),
      }
    })
  },
}
const med = (arr: number[]) => [...arr].sort((a, b) => a - b)[Math.floor((arr.length - 1) * 0.5)]!
const [baseBytes, candidateBytes] = await Promise.all(
  [[], [inject]].map(async (plugins) => {
    const built = await esbuild.build({
      entryPoints: ['src/core/translator.ts'],
      bundle: true,
      minify: true,
      format: 'esm',
      target: 'es2022',
      write: false,
      plugins,
    })
    return built.outputFiles[0]!.contents.length
  }),
)
const size = candidateBytes! - baseBytes!
const parent = resolve('.output')
mkdirSync(parent, { recursive: true })
const work = mkdtempSync(join(parent, 'short-eval-'))
const saved = {
  baseline: { pages: [] as PageResult[], bench: [] as BenchResult[] },
  candidate: { pages: [] as PageResult[], bench: [] as BenchResult[] },
}
try {
  for (const variant of ['baseline', 'candidate'] as const) {
    await esbuild.build({
      entryPoints: { page: 'scripts/colab-opt/short-page-workload.ts', bench: 'scripts/bench.ts' },
      outdir: join(work, variant),
      outExtension: { '.js': '.mjs' },
      platform: 'node',
      target: 'es2022',
      format: 'esm',
      bundle: true,
      external: ['happy-dom'],
      plugins: variant === 'candidate' ? [inject] : [],
    })
  }
  for (let pair = 0; pair < 4; pair++) {
    const order = pair % 2 ? (['candidate', 'baseline'] as const) : (['baseline', 'candidate'] as const)
    for (const variant of order) {
      const pageFile = join(work, 'page.json')
      execFileSync(process.execPath, [join(work, variant, 'page.mjs'), model, pageFile])
      saved[variant].pages.push(JSON.parse(readFileSync(pageFile, 'utf8')) as PageResult)
      const bench = execFileSync(process.execPath, [join(work, variant, 'bench.mjs'), '--json'], { encoding: 'utf8' })
      saved[variant].bench.push(JSON.parse(bench) as BenchResult)
    }
  }
  const before = saved.baseline.pages[0]!.predictions
  const after = saved.candidate.pages[0]!.predictions
  const losses = before.filter((row, i) => row.ui && row.translated && !after[i]!.translated)
  const mistakes = (rows: Prediction[]) => rows.filter((row) => !row.ui && row.translated).length
  const ratio = (after: number[], before: number[]) => med(after.map((v, i) => v / before[i]! - 1))
  const pageDelta = ratio(
    saved.candidate.pages.map((p) => med(p.scanMs)),
    saved.baseline.pages.map((p) => med(p.scanMs)),
  )
  const benchDelta = ratio(
    saved.candidate.bench.map((p) => p.dom5000.translateMedianMs),
    saved.baseline.bench.map((p) => p.dom5000.translateMedianMs),
  )
  const microseconds = med(saved.candidate.pages.flatMap((row) => row.microseconds))
  const fixturePreserved = saved.baseline.pages.every(
    (row, i) => row.fixtureDigest === saved.candidate.pages[i]!.fixtureDigest,
  )
  const gates = {
    lessProse: mistakes(after) < mistakes(before),
    exactPreserved: losses.length === 0 && fixturePreserved,
    size: size < 5120,
    subMicrosecond: microseconds < 1,
    scanBelowTwoPercent: pageDelta < 0.02 && benchDelta < 0.02,
  }
  const report = {
    date: new Date().toISOString(),
    sizeBytes: size,
    standaloneBytes,
    microseconds,
    pageDelta,
    benchDelta,
    falseTranslationsBefore: mistakes(before),
    falseTranslationsAfter: mistakes(after),
    lostUi: losses,
    holdoutCases: before.length,
    gates,
    accepted: Object.values(gates).every(Boolean),
    runs: saved,
  }
  writeFileSync(reportPath, JSON.stringify(report, null, 2))
  process.stdout.write(JSON.stringify({ ...report, runs: undefined, lostUi: losses.length }) + '\n')
} finally {
  rmSync(work, { recursive: true, force: true })
}
