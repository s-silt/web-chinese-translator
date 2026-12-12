/**
 * 内置词典去重：同一词条在 5 个以上站点、每种语言的译文都完全一致时下沉到 common.json；
 * 站点表里与 common 各语言译文都相同的词条删去（common 已兜底）。
 * 用法：tsx scripts/dict-pro/fold.ts [--dry]
 * common 已有词条的译文不改；多义词（随行业变化）、单测哨兵词条与 Devin 表不参与。
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { BUILTIN_DICTIONARY_META, DICTIONARY_LANGUAGES } from '../../src/translation/dictionaries/index'
import { POLYSEMOUS } from './terms'

type Table = Record<string, string>

const MIN_SITES = 5
/** 单测按站点表断言的词条 */
const SENTINELS: Readonly<Record<string, readonly string[]>> = { devin: ['Settings', 'Analyze'], cursor: ['Models'] }
/** Devin 审查页词条按路由筛选，整表不参与 */
const SKIP_SITES = new Set(['devin'])

const dry = process.argv.includes('--dry')
const path = (lang: string, id: string): string => `public/dictionaries/${lang}/${id}.json`
const read = (lang: string, id: string): Table => JSON.parse(readFileSync(path(lang, id), 'utf8')) as Table

const filesOf = (lang: string): string[] =>
  readdirSync(`public/dictionaries/${lang}`)
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.slice(0, -5))
    .sort()
/** 已生成的语言与站点：GPU 补译前只有原有语言与原有站点 */
const LANGS = DICTIONARY_LANGUAGES.filter((lang) => existsSync(`public/dictionaries/${lang}`))
const present = new Set(filesOf('zh-CN'))
for (const lang of LANGS) {
  if (filesOf(lang).join() !== [...present].join()) throw new Error(`${lang} 目录与 zh-CN 不一致`)
}
const ids = BUILTIN_DICTIONARY_META.map((meta) => meta.id).filter((id) => present.has(id))
const tables = new Map(LANGS.map((lang) => [lang, new Map(ids.map((id) => [id, read(lang, id)]))]))
const common = new Map(LANGS.map((lang) => [lang, read(lang, 'common')]))
const zhCN = tables.get('zh-CN')!
const commonCN = common.get('zh-CN')!

/** 该站该词条的各语言译文，以 \u0000 连接；缺任一语言返回 undefined */
const signature = (id: string, key: string): string | undefined => {
  const values: string[] = []
  for (const lang of LANGS) {
    const value = tables.get(lang)!.get(id)![key]
    if (value === undefined) return undefined
    values.push(value)
  }
  return values.join('\u0000')
}

const sitesByKey = new Map<string, string[]>()
for (const id of ids) {
  if (SKIP_SITES.has(id)) continue
  for (const key of Object.keys(zhCN.get(id)!)) {
    const list = sitesByKey.get(key) ?? []
    list.push(id)
    sitesByKey.set(key, list)
  }
}

const sunk: string[] = []
for (const [key, siteIds] of sitesByKey) {
  if (siteIds.length < MIN_SITES || POLYSEMOUS.has(key) || Object.hasOwn(commonCN, key)) continue
  const counts = new Map<string, number>()
  for (const id of siteIds) {
    const sig = signature(id, key)
    if (sig !== undefined) counts.set(sig, (counts.get(sig) ?? 0) + 1)
  }
  const [best, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
  if (count < MIN_SITES) continue
  const values = best.split('\u0000')
  LANGS.forEach((lang, index) => {
    common.get(lang)![key] = values[index]!
  })
  sunk.push(key)
}

let removed = 0
for (const id of ids) {
  if (SKIP_SITES.has(id)) continue
  const keep = new Set(SENTINELS[id] ?? [])
  for (const key of Object.keys(zhCN.get(id)!)) {
    if (keep.has(key) || !Object.hasOwn(commonCN, key)) continue
    const same = LANGS.every((lang) => tables.get(lang)!.get(id)![key] === common.get(lang)![key])
    if (!same) continue
    for (const lang of LANGS) delete tables.get(lang)!.get(id)![key]
    removed++
  }
}

if (!dry) {
  for (const lang of LANGS) {
    writeFileSync(path(lang, 'common'), JSON.stringify(common.get(lang)!) + '\n')
    for (const id of ids) writeFileSync(path(lang, id), JSON.stringify(tables.get(lang)!.get(id)!) + '\n')
  }
}
process.stdout.write(`sunk ${sunk.length} removed ${removed}${dry ? ' (dry)' : ''}\n${sunk.join(' | ')}\n`)
