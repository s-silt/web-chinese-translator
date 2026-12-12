/**
 * 组装 GPU 批精译的输入包：内置词典现有词条 + 种子表 + 公开页采集到的控件文字。
 * 用法：tsx scripts/dict-pro/prepare.ts <packet.json> <harvest.json...>
 * 现有译文原样带入（known），只让模型补缺失的「站点 × 词条 × 语言」；采集词条标记 harvested，由 zh-CN 轮判定是否属于固定界面文字。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { ACCEPTED_WORDS, MAINLAND_TERMS } from '../data/mainland-terms'
import { SIMPLIFIED_ONLY_CHARS, TRADITIONAL_WORDS } from '../data/simplified-only'
import { BUILTIN_DICTIONARY_META, DICTIONARY_LANGUAGES } from '../../src/translation/dictionaries/index'
import { POLYSEMOUS } from './terms'

type Table = Record<string, string>

interface SiteInfo {
  readonly domain: string
  readonly urls: readonly string[]
}
interface AddedSite extends SiteInfo {
  readonly id: string
  readonly label: string
  readonly hosts: readonly string[]
  readonly category: string
}
interface Registry {
  readonly existing: Readonly<Record<string, SiteInfo>>
  readonly added: readonly AddedSite[]
}
interface Seeds {
  readonly categories: Readonly<Record<string, string>>
  readonly sites: Readonly<Record<string, string>>
}
interface Harvest {
  readonly pages: ReadonlyArray<{
    readonly site: string
    readonly error?: string
    readonly strings?: ReadonlyArray<{ text: string; count: number }>
  }>
}
export interface PacketItem {
  readonly key: string
  /** 采集所得、未经人工确认，由 zh-CN 轮判定是否保留 */
  readonly harvested?: true
}
export interface Packet {
  readonly langs: readonly string[]
  readonly sites: Readonly<
    Record<string, { readonly label: string; readonly domain: string; readonly category: string }>
  >
  readonly items: Readonly<Record<string, readonly PacketItem[]>>
  readonly known: Readonly<Record<string, Readonly<Record<string, Table>>>>
  readonly zhTW: {
    readonly simplifiedOnly: string
    readonly traditionalWords: readonly string[]
    readonly mainland: ReadonlyArray<readonly [string, string]>
    readonly accepted: readonly string[]
  }
}

const MAX_SITE_KEYS = 180
const MAX_EXISTING_ADDITIONS = 30
/** 不补采集词：Devin 审查页词条按路由筛选，Colab 词表随笔记本外壳单独维护 */
const NO_HARVEST = new Set(['devin', 'colab'])
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const HARVEST_TEXT = /^[A-Z][A-Za-z' &.,?!()+:-]*[A-Za-z?!)]$/
const MAX_HARVEST_WORDS = 4

const [outPath, ...harvestPaths] = process.argv.slice(2)
if (outPath === undefined || harvestPaths.length === 0)
  throw new Error('usage: prepare.ts <packet.json> <harvest.json...>')

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T
const registry = readJson<Registry>('scripts/dict-pro/sites.json')
const seeds = readJson<Seeds>('scripts/dict-pro/seeds.json')
const splitSeed = (value: string | undefined): string[] =>
  value === undefined
    ? []
    : value
        .split('|')
        .map((part) => part.trim())
        .filter((part) => part !== '')

const metaById = new Map(BUILTIN_DICTIONARY_META.map((meta) => [meta.id, meta]))
for (const site of registry.added) {
  if (!metaById.has(site.id)) throw new Error(`metadata.json 缺少 ${site.id}`)
}

const tableOf = (lang: string, id: string): Table => {
  try {
    return readJson<Table>(`public/dictionaries/${lang}/${id}.json`)
  } catch {
    return {}
  }
}
const common = tableOf('zh-CN', 'common')

/** 各站采集到的控件文字，按出现次数排序 */
const harvested = new Map<string, Map<string, number>>()
for (const path of harvestPaths) {
  for (const page of readJson<Harvest>(path).pages) {
    if (page.error !== undefined || page.strings === undefined) continue
    const counts = harvested.get(page.site) ?? new Map<string, number>()
    harvested.set(page.site, counts)
    for (const { text, count } of page.strings) {
      if (!HARVEST_TEXT.test(text) || text.split(' ').length > MAX_HARVEST_WORDS) continue
      counts.set(text, (counts.get(text) ?? 0) + count)
    }
  }
}
const harvestFor = (id: string, skip: ReadonlySet<string>, limit: number): PacketItem[] =>
  [...(harvested.get(id) ?? new Map<string, number>())]
    .filter(([text]) => !skip.has(text) && !Object.hasOwn(common, text))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(0, limit))
    .map(([key]) => ({ key, harvested: true }))

const sites: Record<string, { label: string; domain: string; category: string }> = {
  common: {
    label: 'any website',
    domain: 'generic web application interface shared by many sites',
    category: 'generic',
  },
}
const items: Record<string, PacketItem[]> = { common: Object.keys(common).map((key) => ({ key })) }

for (const meta of BUILTIN_DICTIONARY_META) {
  const added = registry.added.find((site) => site.id === meta.id)
  const domain = added?.domain ?? registry.existing[meta.id]?.domain ?? meta.label
  sites[meta.id] = { label: meta.label, domain, category: meta.category }
  const existingKeys = Object.keys(tableOf('zh-CN', meta.id))
  const seedKeys =
    added === undefined ? [] : [...splitSeed(seeds.sites[meta.id]), ...splitSeed(seeds.categories[meta.category])]
  const own = [...new Set([...existingKeys, ...seedKeys])].filter((key) => !UNSAFE_KEYS.has(key) && key.length <= 200)
  // 新站的通用词若已在 common 中，交给 common（多义词仍按站点语境另译）；现有站点的词条原样保留
  const base = added === undefined ? own : own.filter((key) => POLYSEMOUS.has(key) || !Object.hasOwn(common, key))
  const seen = new Set(base)
  const extra = NO_HARVEST.has(meta.id)
    ? []
    : harvestFor(meta.id, seen, added === undefined ? MAX_EXISTING_ADDITIONS : MAX_SITE_KEYS - base.length)
  items[meta.id] = [...base.map((key) => ({ key })), ...extra]
}

const known: Record<string, Record<string, Table>> = {}
for (const lang of DICTIONARY_LANGUAGES) {
  const byLang: Record<string, Table> = {}
  for (const id of Object.keys(items)) {
    const table = tableOf(lang, id)
    if (Object.keys(table).length > 0) byLang[id] = table
  }
  known[lang] = byLang
}

const packet: Packet = {
  langs: DICTIONARY_LANGUAGES,
  sites,
  items,
  known,
  zhTW: {
    simplifiedOnly: [...SIMPLIFIED_ONLY_CHARS].join(''),
    traditionalWords: TRADITIONAL_WORDS,
    mainland: MAINLAND_TERMS,
    accepted: ACCEPTED_WORDS,
  },
}
writeFileSync(outPath, JSON.stringify(packet))

let todo = 0
for (const lang of DICTIONARY_LANGUAGES) {
  for (const [id, list] of Object.entries(items)) {
    const have = known[lang]?.[id] ?? {}
    todo += list.filter((item) => !Object.hasOwn(have, item.key)).length
  }
}
const harvestedCount = Object.values(items)
  .flat()
  .filter((item) => item.harvested === true).length
process.stdout.write(
  `sites ${Object.keys(items).length} keys ${Object.values(items).flat().length} harvested ${harvestedCount} todo ${todo}\n`,
)
