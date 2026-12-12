import type { Table } from '../../core/table'
import type { PageDictionary } from '../../core/types'

/** The CLI enables tracing before loading source dictionaries. Browser builds only need the merged result. */
interface DictionaryTrace {
  readonly merges: WeakMap<PageDictionary, readonly PageDictionary[]>
  readonly preserved: WeakMap<Table, ReadonlySet<string>>
}

let tracing: DictionaryTrace | undefined

export function traceDictionarySources(): DictionaryTrace {
  return (tracing ??= { merges: new WeakMap(), preserved: new WeakMap() })
}

export function recordDictionaryMerge(result: PageDictionary, inputs: readonly PageDictionary[]): PageDictionary {
  tracing?.merges.set(result, inputs)
  return result
}

/** A null scoped value explicitly preserves the source spelling of a proper name over a global translation. */
export function scopedWithSourceNames(entries: Readonly<Record<string, string | null>>): Table {
  const table: Record<string, string> = Object.create(null)
  const names = tracing ? new Set<string>() : undefined
  for (const [key, value] of Object.entries(entries)) {
    table[key] = value ?? key
    if (value === null) names?.add(key)
  }
  if (names) tracing!.preserved.set(table, names)
  return table
}
