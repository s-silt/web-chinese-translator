/** Build a provenance ledger and then a model packet from an explicit reviewed allowlist.
 * bun scripts/framework-ui/align-terms.ts capture.json ledger.json [selection.json packet.json]
 * selection.json is {"common":["..."],"colab":["..."],"github":["..."]}.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createMatcher } from '../../src/core/matcher'
import { detectPages } from '../../src/core/page'
import { zhCN } from '../../src/locales/zh-CN'
import { zhTW } from '../../src/locales/zh-TW'
import { MAINLAND_TERMS, ACCEPTED_WORDS } from '../data/mainland-terms'
import { SIMPLIFIED_ONLY_CHARS } from '../data/simplified-only'
import type { Visit } from './crawler'

const languages = ['zh-CN', 'zh-TW', 'ja', 'ko'] as const
const args = process.argv.slice(2)
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const readTable = (site: string, lang: string): Record<string, string> =>
  read('public/dictionaries/' + lang + '/' + site + '.json')
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const matchers = { 'zh-CN': createMatcher(zhCN), 'zh-TW': createMatcher(zhTW) }
type Site = 'common' | 'colab' | 'github'
interface Evidence {
  url: string
  action: string
  surface: string
  kind: string
}
function owner(url: string): Site {
  const h = new URL(url).hostname
  return h === 'github.com' || h === 'gist.github.com'
    ? 'github'
    : h === 'colab.research.google.com'
      ? 'colab'
      : 'common'
}
export function ledger(pages: Visit[]) {
  const rows = new Map<string, { site: Site; key: string; observed: Evidence[] }>()
  for (const page of pages)
    for (const action of page.actions)
      for (const surface of action.fresh)
        for (const term of surface.terms) {
          const site = owner(page.finalUrl),
            id = JSON.stringify([site, term.text])
          const row = rows.get(id) ?? { site, key: term.text, observed: [] }
          const item = { url: page.finalUrl, action: action.kind, surface: surface.role, kind: term.kind }
          if (!row.observed.some((x) => JSON.stringify(x) === JSON.stringify(item))) row.observed.push(item)
          rows.set(id, row)
        }
  return [...rows.values()].sort((a, b) => a.site.localeCompare(b.site) || a.key.localeCompare(b.key))
}
function main() {
  const [capture, ledgerFile, selected, packetFile] = args
  if (!capture || !ledgerFile) throw Error('Pass capture.json ledger.json [selection.json packet.json]')
  const all = ledger(read(capture).pages)
  const common = Object.fromEntries(languages.map((l) => [l, readTable('common', l)]))
  const colab = Object.fromEntries(languages.map((l) => [l, readTable('colab', l)]))
  const observed = all.map((row) => {
    const translations: Partial<Record<(typeof languages)[number], string>> = {}
    for (const lang of languages) {
      let value: string | undefined = common[lang]![row.key]
      if (row.site === 'colab') value = colab[lang]![row.key] ?? value
      if (row.site === 'github' && (lang === 'zh-CN' || lang === 'zh-TW')) {
        value = matchers[lang].translate(row.key, detectPages(new URL(row.observed[0]!.url)))
      }
      if (value) translations[lang] = value
    }
    return { ...row, translations }
  })
  writeFileSync(ledgerFile, JSON.stringify(observed, null, 2))
  if (!selected && !packetFile) return
  if (!selected || !packetFile) throw Error('Provide both selection and packet paths')
  const rows: typeof observed = []
  const chosen = read(selected) as Partial<Record<Site, string[]>>
  for (const [site, keys] of Object.entries(chosen))
    for (const key of keys) {
      const row = observed.find((x) => x.site === site && x.key === key)
      if (!row) throw Error('Unobserved key ' + JSON.stringify([site, key]))
      if (rows.includes(row)) throw Error('Duplicate selection ' + key)
      rows.push(row)
    }
  const files = [
    'docs/GLOSSARY.md',
    'docs/GLOSSARY.zh-TW.md',
    'scripts/data/mainland-terms.ts',
    'scripts/data/simplified-only.ts',
  ]
  const content = files.map((f) => readFileSync(f, 'utf8'))
  const packet = {
    rows,
    glossary: { 'zh-CN': content[0], 'zh-TW': content[1] },
    termLists: {
      mainland: MAINLAND_TERMS,
      accepted: ACCEPTED_WORDS,
      simplifiedOnly: [...SIMPLIFIED_ONLY_CHARS].join(''),
    },
    policyHashes: Object.fromEntries(files.map((f, i) => [f, hash(content[i]!)])),
  }
  writeFileSync(packetFile, JSON.stringify(packet, null, 2))
}
if (import.meta.main) main()
