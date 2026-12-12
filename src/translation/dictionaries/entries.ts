import { browser } from 'wxt/browser'
import { isPageLocale } from '../../shared/locale'
import { isDevinReviewEntry, isDevinReviewRoute } from '../sites'
import type { TargetLanguage } from '../target-language'
import { BUILTIN_DICTIONARY_META, DICTIONARY_LANGUAGES, MAX_FIXED_ENTRIES } from './index'

type Entries = Readonly<Record<string, string>>
export type DictionaryLoader = (id: string, language: TargetLanguage) => Promise<Entries>

const EMPTY: Entries = Object.freeze({})
const IDS = new Set(['common', ...BUILTIN_DICTIONARY_META.map((d) => d.id)])
const LANGS: ReadonlySet<TargetLanguage> = new Set(DICTIONARY_LANGUAGES)

export function hasBundledDictionary(language: TargetLanguage): boolean {
  return LANGS.has(language)
}

/** 打包本地 JSON（扩展只读资源，不是网页请求，不新增 web_accessible_resources）。 */
async function readBundledTable(id: string, language: TargetLanguage): Promise<Entries> {
  const readOnce = async (): Promise<Entries> => {
    const path = `/dictionaries/${language}/${id}.json`
    const response = await fetch(browser.runtime.getURL(path as Parameters<typeof browser.runtime.getURL>[0]))
    if (!response.ok) throw new Error('Bundled dictionary unavailable')
    const data: unknown = await response.json()
    if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error('Invalid dictionary')
    const pairs = Object.entries(data)
    if (
      pairs.length > MAX_FIXED_ENTRIES ||
      pairs.some(
        ([key, value]) =>
          ['__proto__', 'prototype', 'constructor'].includes(key) ||
          !key.trim() ||
          key.length > 200 ||
          typeof value !== 'string' ||
          !value.trim() ||
          value.length > 400,
      )
    ) {
      throw new Error('Invalid dictionary')
    }
    return Object.freeze(Object.fromEntries(pairs))
  }
  try {
    return await readOnce()
  } catch {
    return await readOnce()
  }
}

/** LRU 缓存 loader：同 key 未结算并发只读一次；成功后入 8 项 LRU；失败回退空表且可重试。 */
export function createBuiltinLoader(read: DictionaryLoader = readBundledTable): DictionaryLoader {
  const cache = new Map<string, Entries>()
  const pending = new Map<string, Promise<Entries>>()
  return (id, language) => {
    if (!IDS.has(id) || !LANGS.has(language)) return Promise.resolve(EMPTY)
    const key = `${language}:${id}`
    const cached = cache.get(key)
    if (cached) {
      cache.delete(key)
      cache.set(key, cached)
      return Promise.resolve(cached)
    }
    const inflight = pending.get(key)
    if (inflight) return inflight
    // Register the shared promise before calling even a synchronous or reentrant loader.
    const request: Promise<Entries> = Promise.resolve()
      .then(() => read(id, language))
      .then(
        (entries) => {
          pending.delete(key)
          cache.set(key, entries)
          while (cache.size > 8) cache.delete(cache.keys().next().value!)
          return entries
        },
        () => {
          pending.delete(key)
          return EMPTY
        },
      )
    pending.set(key, request)
    return request
  }
}

export const builtinTranslations = createBuiltinLoader()

interface CustomEntries {
  readonly entries: Entries
}

/** 合并：common 底表 → 按顺序叠内置 → 叠自定义。重复 key 仍以后者为准；超过 MAX_FIXED_ENTRIES 时截断优先保留后方自定义。 */
export async function mergeFixedEntries(
  ids: readonly string[],
  custom: readonly CustomEntries[],
  language: TargetLanguage,
  load: DictionaryLoader = builtinTranslations,
  page?: URL,
): Promise<Entries> {
  if (!LANGS.has(language)) return EMPTY
  // Imported fixed dictionaries have no target-language field. Only the bundled tables are localized.
  const includeCustom = isPageLocale(language) && custom.length > 0
  const selected = [...new Set(ids)].filter((id) => id !== 'common' && IDS.has(id))
  if (selected.length === 0 && !includeCustom) return EMPTY
  const loadedIds = ['common', ...selected]
  const tables = await Promise.all(loadedIds.map((id) => load(id, language)))
  const filterDevinReview = selected.includes('devin') && (page === undefined || !isDevinReviewRoute(page))
  const chosen: Record<string, string> = Object.create(null)
  let count = 0
  const addLayer = (table: Entries, skipDevinReview: boolean): boolean => {
    for (const key of Object.keys(table)) {
      if (skipDevinReview && isDevinReviewEntry(key)) continue
      if (!(key in chosen)) {
        chosen[key] = table[key]!
        count += 1
        if (count >= MAX_FIXED_ENTRIES) return true
      }
    }
    return false
  }
  if (includeCustom) {
    for (let i = custom.length - 1; i >= 0; i -= 1) {
      if (addLayer(custom[i]!.entries, false)) return chosen
    }
  }
  for (let i = tables.length - 1; i >= 0; i -= 1) {
    if (addLayer(tables[i]!, filterDevinReview && loadedIds[i] === 'devin')) return chosen
  }
  return chosen
}
