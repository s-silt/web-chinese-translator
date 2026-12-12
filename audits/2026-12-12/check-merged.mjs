import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { mergeFixedEntries as after } from '../../src/translation/dictionaries/entries.ts'
import {
  BUILTIN_DICTIONARY_META as sites,
  DICTIONARY_LANGUAGES as languages,
} from '../../src/translation/dictionaries/index.ts'

// Use the audited loader with the current site's unchanged language and routing metadata.
// The generated loader can also be passed as the optional argument to bench.mjs.
const ref = '63f0d0dd8d7d7432014dfe9527b92e2abcb57d57'
const oldSource = execFileSync('git', ['show', ref + ':src/translation/dictionaries/entries.ts'], { encoding: 'utf8' })
const baseline = '.harvest/replay-20261212/entries.ts'
mkdirSync('.harvest/replay-20261212', { recursive: true })
const code = oldSource
  .replaceAll("from '../", "from '../../src/translation/dictionaries/../")
  .replace("from './index'", "from '../../src/translation/dictionaries/index'")
writeFileSync(baseline, code)
const { mergeFixedEntries: before } = await import(pathToFileURL(baseline).href)
const samples = new Map(),
  digest = createHash('sha256')
const load = async (id, lang) => {
  const name = lang + '/' + id
  if (!samples.has(name))
    samples.set(name, Object.freeze(JSON.parse(readFileSync('public/dictionaries/' + name + '.json', 'utf8'))))
  return samples.get(name)
}
let checks = 0
for (const lang of languages)
  for (const site of sites) {
    const ids = [site.id]
    for (const custom of [[], [{ entries: { Settings: '设置优先', Custom: '用户' } }]]) {
      const args = [ids, custom, lang, load, new URL('https://' + site.hosts[0] + '/')]
      const old = JSON.stringify(await before(...args))
      const current = JSON.stringify(await after(...args))
      if (old !== current) throw Error('mismatch ' + lang + '/' + site.id)
      digest.update(current)
      checks++
    }
  }
process.stdout.write(
  JSON.stringify({ checks, tables: samples.size, mergedBytesEqual: true, sha256: digest.digest('hex') }),
)
