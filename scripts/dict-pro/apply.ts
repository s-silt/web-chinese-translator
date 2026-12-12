/**
 * 把 GPU 批精译结果落盘到 public/dictionaries/<语言>/<站点>.json。
 * 用法：tsx scripts/dict-pro/apply.ts <packet.json> <result.json...>
 * 多台 GPU 分语言跑出的结果按语言、词条合并（以各文件 timings 里完成的语言为准，后面的文件覆盖前面的）；
 * 只收各语言都有译文的词条（键集合与 zh-CN 严格一致），并复核与运行时 loader 相同的上限；之后再跑 fold.ts 去重。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import {
  BUILTIN_DICTIONARY_META,
  DICTIONARY_LANGUAGES,
  MAX_FIXED_ENTRIES,
} from '../../src/translation/dictionaries/index'
import { ACCEPTED_WORDS, MAINLAND_TERMS } from '../data/mainland-terms'
import { simplifiedChars } from '../data/simplified-only'
import type { Packet } from './prepare'

type Table = Record<string, string>
interface Result {
  readonly translations: Readonly<Record<string, Readonly<Record<string, Table>>>>
  readonly timings: Readonly<Record<string, number>>
}

const [packetPath, ...resultPaths] = process.argv.slice(2)
if (packetPath === undefined || resultPaths.length === 0)
  throw new Error('usage: apply.ts <packet.json> <result.json...>')
const packet = JSON.parse(readFileSync(packetPath, 'utf8')) as Packet
const translations: Record<string, Record<string, Table>> = {}
for (const path of resultPaths) {
  const result = JSON.parse(readFileSync(path, 'utf8')) as Result
  for (const lang of Object.keys(result.timings)) {
    const merged = (translations[lang] ??= {})
    for (const [id, table] of Object.entries(result.translations[lang] ?? {})) merged[id] = { ...merged[id], ...table }
  }
}
const missingLangs = DICTIONARY_LANGUAGES.filter((lang) => translations[lang] === undefined)
if (missingLangs.length > 0) throw new Error(`缺少语言：${missingLangs.join(', ')}`)
const UNSAFE = new Set(['__proto__', 'prototype', 'constructor'])
/** 早期批次把缺失的编号写成了字面量 */
const PLACEHOLDER = /^(?:missing|null|none)$/i
/** 中文与拉丁字母、数字之间加空格（docs/GLOSSARY.md 第 2 节）；只处理新生成的译文 */
const HAN_LATIN = /(?<=\p{Script=Han})(?=[A-Za-z0-9])|(?<=[A-Za-z0-9])(?=\p{Script=Han})/gu

const usable = (key: string, value: string | undefined): value is string =>
  typeof value === 'string' &&
  value.trim() !== '' &&
  value.length <= 400 &&
  (!PLACEHOLDER.test(value) || PLACEHOLDER.test(key))
type LanguageCode = (typeof DICTIONARY_LANGUAGES)[number]
type FixEntry = readonly [string, string] | Readonly<Partial<Record<LanguageCode, string>>>
const LANG_SET: ReadonlySet<string> = new Set(DICTIONARY_LANGUAGES)
const isPair = (entry: FixEntry): entry is readonly [string, string] => Array.isArray(entry)

const overrides = JSON.parse(readFileSync('scripts/dict-pro/overrides.json', 'utf8')) as {
  dropHarvested: readonly string[]
  drop: Readonly<Record<string, readonly string[]>>
  zhTWReplace: ReadonlyArray<readonly [string, string]>
  fixes: Readonly<Record<string, Readonly<Record<string, FixEntry>>>>
}
const skipHarvest = new Set(overrides.dropHarvested)
for (const [id, siteFixes] of Object.entries(overrides.fixes)) {
  for (const [key, entry] of Object.entries(siteFixes)) {
    if (isPair(entry)) continue
    for (const [lang, text] of Object.entries(entry)) {
      if (!LANG_SET.has(lang)) throw new Error(`overrides.json ${id} ${key} 含未知语言：${lang}`)
      if (typeof text !== 'string' || text.trim() === '' || text !== text.trim()) {
        throw new Error(`overrides.json ${id} ${key} (${lang}) 译文非法：${JSON.stringify(text)}`)
      }
    }
  }
}
/** 人工复核定下的各语种译文（二元组为 [zh-CN, zh-TW]，对象为按语言代码精确覆盖） */
const fixed = (lang: LanguageCode, id: string, key: string): string | undefined => {
  const entry = overrides.fixes[id]?.[key]
  if (entry === undefined) return undefined
  return isPair(entry) ? (lang === 'zh-CN' ? entry[0] : lang === 'zh-TW' ? entry[1] : undefined) : entry[lang]
}
/** 越南语译文没有越南语专用字母、却与另一种拉丁字母语言的译文相同：模型跑成了那种语言 */
const VIETNAMESE_LETTER = /[ăâđêôơưĂÂĐÊÔƠƯạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/u
const OTHER_LATIN = ['fr', 'es', 'pt', 'it', 'de'] as const
const wrongLanguage = (lang: string, id: string, key: string, value: string): boolean =>
  lang === 'vi' &&
  value !== key &&
  !VIETNAMESE_LETTER.test(value.normalize('NFC')) &&
  OTHER_LATIN.some((other) => translations[other]?.[id]?.[key] === value)
let noop = 0
const mainland: string[] = []

const ids = ['common', ...BUILTIN_DICTIONARY_META.map((meta) => meta.id)]
let incomplete = 0
let fallback = 0
let spaced = 0
const counts: Record<string, number> = {}
const sizes: Record<string, number> = {}
for (const lang of DICTIONARY_LANGUAGES) mkdirSync(`public/dictionaries/${lang}`, { recursive: true })
for (const id of ids) {
  const known = (lang: string, key: string): string | undefined => packet.known[lang]?.[id]?.[key]
  const listed = (packet.items[id] ?? []).filter((item) => item.harvested !== true || !skipHarvest.has(id))
  const dropped = new Set(overrides.drop[id] ?? [])
  const listedKeys = new Set(listed.map((item) => item.key))
  for (const key of Object.keys(overrides.fixes[id] ?? {})) {
    if (!listedKeys.has(key)) throw new Error(`overrides.json 修正了不在 ${id} 输入包里的词条：${key}`)
  }
  const keys = listed
    .map((item) => item.key)
    .filter((key) => {
      if (UNSAFE.has(key) || key.trim() === '' || key.length > 200 || dropped.has(key)) return false
      // 已有词条（原有 4 种语言都有译文）不因新语言失败而删除
      if (known('zh-CN', key) !== undefined) return true
      const complete = DICTIONARY_LANGUAGES.every(
        (lang) =>
          fixed(lang, id, key) !== undefined ||
          (usable(key, translations[lang]?.[id]?.[key]) &&
            !wrongLanguage(lang, id, key, translations[lang]![id]![key]!)),
      )
      if (!complete) incomplete++
      // 中文译文与原文相同（品牌名、标识符）：替换不起作用，不收
      if (complete && (fixed('zh-CN', id, key) ?? translations['zh-CN']![id]![key]) === key) {
        noop++
        return false
      }
      return complete
    })
  if (keys.length === 0 || keys.length > MAX_FIXED_ENTRIES) throw new Error(`${id}: ${keys.length} entries`)
  sizes[id] = keys.length
  for (const lang of DICTIONARY_LANGUAGES) {
    const table: Record<string, string> = {}
    for (const key of keys) {
      const existing = fixed(lang, id, key) ?? known(lang, key)
      if (existing !== undefined) {
        if (lang === 'zh-TW' && simplifiedChars(existing).length > 0) {
          throw new Error(`zh-TW ${id} ${JSON.stringify(key)} 含简体字：${existing}`)
        }
        table[key] = existing
        continue
      }
      const value = translations[lang]![id]![key]
      if (!usable(key, value) || wrongLanguage(lang, id, key, value)) {
        // 已有词条在新语言里没有合格译文：保留原文，界面照常显示英文
        table[key] = key
        fallback++
        continue
      }
      const replaced =
        lang === 'zh-TW' ? overrides.zhTWReplace.reduce((text, [from, to]) => text.replaceAll(from, to), value) : value
      const next = lang === 'zh-CN' || lang === 'zh-TW' ? replaced.replace(HAN_LATIN, ' ') : replaced
      if (next !== value) spaced++
      if (lang === 'zh-TW') {
        if (simplifiedChars(next).length > 0) throw new Error(`zh-TW ${id} ${JSON.stringify(key)} 含简体字：${next}`)
        const text = ACCEPTED_WORDS.reduce((rest, word) => rest.replaceAll(word, ''), next)
        for (const [term] of MAINLAND_TERMS) if (text.includes(term)) mainland.push(`${id}:${key}=${next}`)
      }
      table[key] = next
    }
    writeFileSync(`public/dictionaries/${lang}/${id}.json`, JSON.stringify(table) + '\n')
    counts[lang] = (counts[lang] ?? 0) + keys.length
  }
}
const small = Object.entries(sizes).filter(
  ([id, size]) => size < 80 && BUILTIN_DICTIONARY_META.find((meta) => meta.id === id)?.optionalHost === true,
)
process.stdout.write(
  `written ${ids.length} tables × ${DICTIONARY_LANGUAGES.length} languages; skipped incomplete ${incomplete}; no-op ${noop}; fallback ${fallback}; spaced ${spaced}\n${JSON.stringify(counts)}\nnew sites under 80: ${JSON.stringify(Object.fromEntries(small))}\nzh-TW mainland terms: ${mainland.length} ${mainland.slice(0, 20).join(' | ')}\n`,
)
