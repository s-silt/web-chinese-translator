/**
 * Run from the repository root with Bun: bun scripts/colab-opt/tune-index.ts corpus.json report.json
 * corpus.json is a harvest area file or the output of index-corpus.py. No source files are rewritten.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { runInThisContext } from 'node:vm'
import { gzipSync } from 'node:zlib'
import esbuild from 'esbuild'
import { tableEntries } from '../../src/core/table'
import type { LocaleBundle } from '../../src/core/types'
import { zhTW } from '../../src/locales/zh-TW/index'
import { packTwBundle } from '../pack-tables'

interface Geometry {
  bits: number
  branches: number
}
interface Run {
  samples: number[]
  ops: number
  pages: number
  sink: number
  compared: number
  inventory: { keys: number; regex: number }[]
}
const base = { bits: 13, branches: 32 } // geometry at 2b352d2
const grid = [
  base,
  ...[9, 11, 13]
    .flatMap((bits) => [16, 32].map((branches) => ({ bits, branches })))
    .filter((g) => g.bits !== base.bits || g.branches !== base.branches),
]
const nameOf = (g: Geometry) => g.bits + '-' + g.branches
const quantile = (values: number[], q: number) =>
  [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * q)]!

async function bundleWorker(g: Geometry, path: string): Promise<void> {
  await esbuild.build({
    entryPoints: ['scripts/colab-opt/index-workload.ts'],
    outfile: path,
    platform: 'node',
    bundle: true,
    format: 'esm',
    target: 'es2022',
    plugins: [
      {
        name: 'candidate-index-geometry',
        setup(build) {
          build.onLoad({ filter: /[\\/]core[\\/]regexp-index\.ts$/ }, (args) => {
            let contents = readFileSync(args.path, 'utf8')
            for (const [name, value] of [
              ['QUAD_BITS', g.bits],
              ['MAX_BRANCHES', g.branches],
            ] as const) {
              const re = new RegExp('const ' + name + ' = [0-9]+\\b', 'g')
              if ([...contents.matchAll(re)].length !== 1)
                throw new Error('Missing or ambiguous geometry constant ' + name)
              contents = contents.replace(re, 'const ' + name + ' = ' + value)
            }
            return { contents, loader: 'ts', resolveDir: dirname(args.path) }
          })
        },
      },
    ],
  })
}

function measurePacking(minSharedChars: number) {
  const path = resolve('src/locales/zh-TW/index.ts')
  const source = packTwBundle(path, undefined, minSharedChars)
  const bundle = esbuild.buildSync({
    stdin: { contents: source, resolveDir: dirname(path), sourcefile: path },
    bundle: true,
    write: false,
    minify: true,
    format: 'cjs',
    target: 'es2022',
  }).outputFiles[0]!
  const mod: { exports: { zhTW?: LocaleBundle } } = { exports: {} }
  runInThisContext('(function(module,exports){' + bundle.text + '\n})')(mod, mod.exports)
  const packed = mod.exports.zhTW!
  if (packed.length !== zhTW.length) throw new Error('Packed page count changed')
  let entries = 0
  for (const [i, [key, dict]] of zhTW.entries()) {
    if (key !== packed[i]![0]) throw new Error('Packed page order changed')
    for (const part of ['static', 'scoped'] as const) {
      const expected = tableEntries(dict[part])
      if (!isDeepStrictEqual(tableEntries(packed[i]![1][part]), expected))
        throw new Error('Packed table differs: ' + key + '.' + part)
      entries += expected.length
    }
  }
  return { minSharedChars, rawBytes: bundle.contents.length, gzipBytes: gzipSync(bundle.contents).length, entries }
}

function sweepPacking() {
  const packing = [0, 24, 40, 64, 128, 256].map(measurePacking)
  const chosen = [...packing].sort((a, b) => a.gzipBytes - b.gzipBytes || a.rawBytes - b.rawBytes)[0]!
  return { packing, chosen }
}

const [input, output] = process.argv.slice(2)
if (!input || !output) throw new Error('Usage: bun scripts/colab-opt/tune-index.ts corpus.json report.json')
if (input === '--packing-only') {
  const t = performance.now()
  const result = sweepPacking()
  writeFileSync(output, JSON.stringify({ ...result, seconds: (performance.now() - t) / 1000 }, null, 2))
  process.stdout.write(JSON.stringify(result.chosen) + '\n')
  process.exit(0)
}
const corpus = resolve(input)
const work = mkdtempSync(join(tmpdir(), 'wct-index-'))
const start = performance.now()
try {
  const ref = join(work, 'reference.json')
  const samples = new Map<string, Run[]>()
  for (const g of grid) {
    await bundleWorker(g, join(work, nameOf(g) + '.mjs'))
    samples.set(nameOf(g), [])
  }
  // Rotate and reverse the order across fresh processes to limit warm-machine and clock bias.
  for (let pass = 0; pass < 3; pass++) {
    const order = pass === 1 ? [...grid].reverse() : pass === 2 ? [...grid.slice(2), ...grid.slice(0, 2)] : grid
    for (const g of order) {
      const result = join(work, 'timing.json')
      const comparison = nameOf(g) === nameOf(base) ? ref : join(work, 'candidate.json')
      const extra = pass === 0 ? [comparison] : []
      execFileSync(process.execPath, [join(work, nameOf(g) + '.mjs'), corpus, result, ...extra])
      if (pass === 0 && !readFileSync(comparison).equals(readFileSync(ref))) {
        throw new Error('Byte-for-byte translation mismatch for ' + nameOf(g))
      }
      samples.get(nameOf(g))!.push(JSON.parse(readFileSync(result, 'utf8')) as Run)
    }
  }
  const index = grid.map((g) => {
    const runs = samples.get(nameOf(g))!
    const timings = runs.flatMap((run) => run.samples)
    return {
      ...g,
      opsPerBatch: runs[0]!.ops,
      pages: runs[0]!.pages,
      compared: runs[0]!.compared,
      inventory: runs[0]!.inventory,
      medianMs: quantile(timings, 0.5),
      p99Ms: quantile(timings, 0.99),
      runs: runs.map((r) => r.samples),
    }
  })
  const fastest = Math.min(...index.map((r) => r.medianMs))
  // Prefer less allocated per-scope storage when steady-state medians differ by at most 2%.
  const best = index
    .filter((r) => r.medianMs <= fastest * 1.02)
    .sort((a, b) => a.bits - b.bits || a.medianMs - b.medianMs)[0]!
  const { packing, chosen } = sweepPacking()
  const report = {
    date: new Date().toISOString(),
    seconds: (performance.now() - start) / 1000,
    runtime: process.versions,
    index,
    packing,
    selected: { bits: best.bits, branches: best.branches, minSharedChars: chosen.minSharedChars },
  }
  writeFileSync(output, JSON.stringify(report, null, 2))
  process.stdout.write(JSON.stringify(report.selected) + '\n')
} finally {
  rmSync(work, { recursive: true, force: true })
}
