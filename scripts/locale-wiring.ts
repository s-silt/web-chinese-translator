/**
 * 词典文件的组织规则：子文件 <组>/<名>.ts 由 <组>.ts（或其他词典）用 mergeDictionaries 合并，
 * 顶层主文件在 index.ts 注册。check:locale、coverage:locale 与接线测试共用。
 * 合并关系按内容判断：子文件的全部词条都出现在某个词典里（正则、属性规则、行内句规则、标签正则按同一对象），就算被它合并。
 */
import { readdirSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path'
import type { LocaleBundle, PageDictionary, PageKey } from '../src/core/types'

export const LOCALE_DIR = resolve('src/locales/zh-CN')
const NON_DICTIONARY_FILES = new Set(['index.ts', 'helpers.ts', 'overrides.ts', 'replacers.ts'])
const DICTIONARY_FIELDS = new Set([
  'static',
  'scoped',
  'regexp',
  'ignore',
  'attributeRules',
  'inline',
  'mergeText',
  'labels',
  'labelDescriptions',
  'labelRegexp',
  'listNames',
])
/** 原文 → 译文的表 */
type TableField = 'static' | 'scoped' | 'labels' | 'labelDescriptions' | 'listNames'
const TABLE_FIELDS: readonly TableField[] = ['static', 'scoped', 'labels', 'labelDescriptions', 'listNames']

/** 顶层主文件与子目录中的文件（绝对路径，按名称排序）；顶层的 index.ts、helpers.ts 不是词典 */
export function listDictionaryFiles(dir = LOCALE_DIR, top = true): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const full = resolve(dir, name)
      if (statSync(full).isDirectory()) return listDictionaryFiles(full, false)
      if (!name.endsWith('.ts')) return []
      return top && NON_DICTIONARY_FILES.has(name) ? [] : [full]
    })
}

/** 文件相对 root 的位置：top 顶层主文件，sub 子目录中的文件，outside 不在 root 下 */
export function placeOf(file: string, root = LOCALE_DIR): 'top' | 'sub' | 'outside' {
  const rel = relative(root, file)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return 'outside'
  return /[\\/]/.test(rel) ? 'sub' : 'top'
}

/** 顶层的 index.ts、helpers.ts：不是词典 */
export function isNonDictionaryFile(file: string, root = LOCALE_DIR): boolean {
  return placeOf(file, root) === 'top' && NON_DICTIONARY_FILES.has(basename(file))
}

/** 子文件 <组>/<名>.ts 约定的上级文件 <组>.ts；其他文件返回 undefined */
export function parentOf(file: string, root = LOCALE_DIR): string | undefined {
  return placeOf(file, root) === 'sub' ? `${dirname(file)}.ts` : undefined
}

/**
 * 只含词典字段（static、scoped、regexp、ignore、attributeRules、inline、mergeText、labels、labelDescriptions、
 * labelRegexp、listNames，至少一个）的对象
 */
export function isDictionaryLike(value: unknown): value is PageDictionary {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const keys = Object.keys(value)
  return keys.length > 0 && keys.every((key) => DICTIONARY_FIELDS.has(key))
}

/**
 * 模块分类：有默认导出的是词典；子目录里没有默认导出、也没有词典形状具名导出的是共用工具；
 * 其余（顶层文件、或疑似漏写 export default 的子文件）算缺少默认导出
 */
export function classifyModule(
  module: Readonly<Record<string, unknown>>,
  place: 'top' | 'sub' | 'outside',
): 'dictionary' | 'helper' | 'missing-default' {
  if ('default' in module) return 'dictionary'
  if (place === 'sub' && !Object.values(module).some(isDictionaryLike)) return 'helper'
  return 'missing-default'
}

/** 结构不对的 static / scoped / labels / labelDescriptions / listNames 按空对象处理（结构错误由 check:locale 单独报告） */
export function recordOf(value: unknown): Readonly<Record<string, string>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, string>) : {}
}

export function arrayOf<T>(value: readonly T[] | undefined): readonly T[] {
  return Array.isArray(value) ? value : []
}

const ARRAY_FIELDS = ['regexp', 'ignore', 'attributeRules', 'inline', 'mergeText', 'labelRegexp'] as const

const rawArray = (dict: PageDictionary, field: (typeof ARRAY_FIELDS)[number]): readonly unknown[] =>
  arrayOf<unknown>(dict[field] as readonly unknown[] | undefined)

export function isEmptyDictionary(dict: PageDictionary): boolean {
  return (
    TABLE_FIELDS.every((field) => Object.keys(recordOf(dict[field])).length === 0) &&
    ARRAY_FIELDS.every((field) => rawArray(dict, field).length === 0)
  )
}

export function isMerged(child: PageDictionary, parent: PageDictionary): boolean {
  return (
    TABLE_FIELDS.every((field) => {
      const target = recordOf(parent[field])
      return Object.keys(recordOf(child[field])).every((key) => Object.hasOwn(target, key))
    }) &&
    ARRAY_FIELDS.every((field) => {
      const set = new Set<unknown>(rawArray(parent, field))
      return rawArray(child, field).every((item) => set.has(item))
    })
  )
}

export function overriddenKeys(child: PageDictionary, parent: PageDictionary): string[] {
  return TABLE_FIELDS.flatMap((field) => {
    const target = recordOf(parent[field])
    return Object.entries(recordOf(child[field]))
      .filter(([key, value]) => Object.hasOwn(target, key) && target[key] !== value)
      .map(([key]) => `${field} ${JSON.stringify(key)}`)
  })
}

export function mergedFiles(dicts: ReadonlyMap<string, PageDictionary>, root = LOCALE_DIR): Map<string, string[]> {
  const subs = [...dicts].filter(([file, dict]) => placeOf(file, root) === 'sub' && !isEmptyDictionary(dict))
  return new Map(
    [...dicts].map(([file, dict]) => [
      file,
      subs.filter(([sub, child]) => sub !== file && isMerged(child, dict)).map(([sub]) => sub),
    ]),
  )
}

export function ownEntries(dict: PageDictionary, children: readonly PageDictionary[]): PageDictionary {
  if (children.length === 0) return dict
  const tables = Object.fromEntries(
    TABLE_FIELDS.map((f) => [
      f,
      Object.fromEntries(
        Object.entries(recordOf(dict[f])).filter(([k, v]) => !children.some((c) => recordOf(c[f])[k] === v)),
      ),
    ]),
  )
  const arrays = Object.fromEntries(
    ARRAY_FIELDS.map((f) => {
      const dropped = new Set<unknown>(children.flatMap((c) => rawArray(c, f)))
      return [f, rawArray(dict, f).filter((item) => !dropped.has(item))]
    }),
  )
  return { ...tables, ...arrays } as PageDictionary
}

/** 每个文件自己的词条 */
export function ownEntriesByFile(
  dicts: ReadonlyMap<string, PageDictionary>,
  merged: ReadonlyMap<string, readonly string[]>,
): Map<string, PageDictionary> {
  return new Map(
    [...dicts].map(([file, dict]) => [
      file,
      ownEntries(
        dict,
        (merged.get(file) ?? []).flatMap((sub) => dicts.get(sub) ?? []),
      ),
    ]),
  )
}

/** 主文件在语言包中注册的页面类型 */
export function registeredKeys(dict: PageDictionary, bundle: LocaleBundle): PageKey[] {
  return bundle.filter(([, registered]) => registered === dict).map(([key]) => key)
}

/** 每个文件生效的页面类型：已注册的主文件本身，以及被它（直接或间接）合并的文件 */
export function pageKeysByFile(
  dicts: ReadonlyMap<string, PageDictionary>,
  bundle: LocaleBundle,
  merged: ReadonlyMap<string, readonly string[]>,
  root = LOCALE_DIR,
): Map<string, PageKey[]> {
  const keys = new Map<string, Set<PageKey>>()
  for (const [file, dict] of dicts) {
    if (placeOf(file, root) !== 'top') continue
    const registered = registeredKeys(dict, bundle)
    for (const target of [file, ...(merged.get(file) ?? [])]) {
      const set = keys.get(target) ?? new Set<PageKey>()
      for (const key of registered) set.add(key)
      keys.set(target, set)
    }
  }
  return new Map([...dicts.keys()].map((file) => [file, [...(keys.get(file) ?? [])]]))
}

/** 语言包实际生效的全局 static：按注册顺序，先出现者优先（与匹配器一致） */
export function effectiveStatic(bundle: LocaleBundle): Map<string, string> {
  const result = new Map<string, string>()
  for (const [, dict] of bundle) {
    for (const [key, value] of Object.entries(recordOf(dict.static))) {
      if (!result.has(key)) result.set(key, value)
    }
  }
  return result
}

/** 输出用的相对路径，统一用 / */
export function displayPath(file: string): string {
  return relative(process.cwd(), file).replaceAll('\\', '/')
}
