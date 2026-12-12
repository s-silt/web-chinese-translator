import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
globalThis.chrome = { runtime: { getURL: (path) => resolve('public' + path) } }
let reads = 0
globalThis.fetch = async (path) => {
  reads++
  const data = await readFile(path, 'utf8')
  return { ok: true, json: async () => JSON.parse(data) }
}
const { createBuiltinLoader, mergeFixedEntries } = await import(
  pathToFileURL(resolve(process.argv[2] ?? 'src/translation/dictionaries/entries.ts')).href
)
if (!global.gc) throw Error('Use --expose-gc')
const ids = [
  'common',
  'devin',
  'cursor',
  'stackoverflow',
  'npm',
  'dockerhub',
  'huggingface',
  'vercel',
  'supabase',
  'common',
]
function stats(values) {
  const s = [...values].sort((a, b) => a - b)
  return { n: s.length, median: s[Math.floor(s.length / 2)], p95: s[Math.ceil(0.95 * s.length) - 1] }
}
async function burst() {
  const load = createBuiltinLoader()
  const batch = ids.map((id) => load(id, 'zh-CN'))
  const values = await Promise.all(batch)
  if (values.some((v) => !Object.keys(v).length)) throw Error('bad fixture')
  return batch[0] === batch.at(-1)
}
for (let i = 0; i < 10; i++) await burst()
const cold = [],
  hot = [],
  burstMs = [],
  heap = []
let fingerprint
for (let i = 0; i < 100; i++) {
  const load = createBuiltinLoader()
  const run = () => mergeFixedEntries(['cursor'], [], 'zh-CN', load)
  let t = performance.now()
  const result = await run()
  cold.push(performance.now() - t)
  fingerprint = createHash('sha256').update(JSON.stringify(result)).digest('hex')
  t = performance.now()
  for (let j = 0; j < 50; j++) await run()
  hot.push((performance.now() - t) / 50)
  t = performance.now()
  await burst()
  burstMs.push(performance.now() - t)
}
for (let trial = 0; trial < 7; trial++) {
  global.gc()
  const start = process.memoryUsage().heapUsed
  const loaders = []
  for (let i = 0; i < 32; i++) {
    const load = createBuiltinLoader()
    for (const id of ids.slice(0, 8)) await load(id, 'zh-CN')
    loaders.push(load)
  }
  global.gc()
  heap.push((process.memoryUsage().heapUsed - start) / loaders.length)
  loaders.length = 0
}
reads = 0
const coalesced = await burst()
process.stdout.write(
  JSON.stringify(
    {
      node: process.version,
      fingerprint,
      coldMs: stats(cold),
      hotMs: stats(hot),
      burstMs: stats(burstMs),
      retainedHeapBytesPer8Tables: stats(heap),
      heapSamples: heap,
      readsPer10: reads,
      coalesced,
    },
    null,
    2,
  ),
)
