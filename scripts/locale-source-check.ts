import type { Table } from '../src/core/table'
import type { PageDictionary } from '../src/core/types'
import type { traceDictionarySources } from '../src/locales/shared/dictionary-source'
import type { SlotOverrides } from '../src/locales/zh-TW/overrides'

export type TableField = 'static' | 'scoped' | 'labels' | 'labelDescriptions' | 'listNames'
type Trace = ReturnType<typeof traceDictionarySources>

interface Definition {
  readonly value: string
  readonly source?: object
}

export function definitionRelation(left: Definition, right: Definition): 'conflict' | 'repeat' | 'shared' {
  if (left.value !== right.value) return 'conflict'
  return left.source !== undefined && left.source === right.source ? 'shared' : 'repeat'
}

/** Follow the actual first-wins merge inputs; equal contents alone never establish common authorship. */
export function sourceTable(
  dict: PageDictionary | undefined,
  field: TableField,
  key: string,
  trace: Trace,
): Table | undefined {
  if (!dict) return undefined
  let table = dict[field]
  while (table && Object.hasOwn(table, key)) {
    const inputs = trace.merges.get(dict)
    if (!inputs) return table
    const child = inputs.find((input) => {
      const candidate = input[field]
      return candidate !== undefined && Object.hasOwn(candidate, key)
    })
    if (!child || child[field]![key] !== table[key]) return undefined
    dict = child
    table = child[field]
  }
  return undefined
}

export function isPreservedSource(
  dict: PageDictionary | undefined,
  key: string,
  fallback: ReadonlyMap<string, string>,
  trace: Trace,
): boolean {
  const table = sourceTable(dict, 'scoped', key, trace)
  const global = fallback.get(key)
  return (
    table !== undefined &&
    table[key] === key &&
    trace.preserved.get(table)?.has(key) === true &&
    global !== undefined &&
    global !== key
  )
}

const overrideSections = {
  s: 'static',
  sc: 'scoped',
  l: 'labels',
  ld: 'labelDescriptions',
  ln: 'listNames',
  r: 'regexp',
  lr: 'labelRegexp',
  a: 'attributeRules',
  i: 'inline',
  ig: 'ignore',
  m: 'mergeText',
} as const satisfies Record<keyof SlotOverrides, keyof PageDictionary>

/** Validate even rows ignored by the runtime decoder: malformed fields, repeated or stale keys/indices. */
export function decodeOverrideTranslations(field: string, raw: string, original: PageDictionary): string[] {
  if (!Object.hasOwn(overrideSections, field)) throw new Error(`未知覆寫欄位 ${field}`)
  const section = original[overrideSections[field as keyof typeof overrideSections]]
  const seen = new Set<string>()
  const values: string[] = []
  if (raw === '') return values
  for (const entry of raw.split('\u001e')) {
    const fields = entry.split('\u001f')
    const [key, value] = fields
    if (fields.length !== 2 || !key || !value?.trim()) throw new Error('無效的覆寫鍵值配對')
    if (
      !section ||
      (Array.isArray(section)
        ? !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= section.length
        : !Object.hasOwn(section, key))
    )
      throw new Error(`覆寫找不到來源鍵 ${key}`)
    if (seen.has(key)) throw new Error(`重複的覆寫鍵 ${key}`)
    seen.add(key)
    values.push(value)
  }
  return values
}

/** Recognize a trailing escaped punctuation code point without mistaking a literal backslash for an escape. */
export function regexEndsInPunctuation(source: string): boolean {
  const literalEnd = /(?:\\[.?!]|[.;:!?…\]])\)?[?*+]?\$$/
  if (literalEnd.test(source)) return true
  const match = /(?:^|[^\\])(?:\\\\)*\\(?:u([\da-f]{4})|x([\da-f]{2}))\)?[?*+]?\$$/i.exec(source)
  return match !== null && /[.;:!?…]/.test(String.fromCharCode(parseInt((match[1] ?? match[2])!, 16)))
}
