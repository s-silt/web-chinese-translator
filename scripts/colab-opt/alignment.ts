/** Prepare the public inputs for align.py, or stage a reviewed result outside the dictionaries.
 * bun scripts/colab-opt/alignment.ts prepare <repo> <menu.json> <packet.json>
 * bun scripts/colab-opt/alignment.ts stage <repo> <packet.json> <reviewed.json> <empty-output-dir>
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { MAINLAND_TERMS, ACCEPTED_WORDS } from '../data/mainland-terms'
import { SIMPLIFIED_ONLY_CHARS, simplifiedChars } from '../data/simplified-only'

const languages = ['zh-CN', 'zh-TW', 'ja', 'ko'] as const
type Lang = (typeof languages)[number]
type Values = Partial<Record<Lang, string>>
type Table = Record<string, string>
interface Row {
  site: string
  key: string
  translations: Values
}
interface Packet {
  rows: Row[]
  glossary: Record<string, string>
  termLists: Record<string, unknown>
  policyHashes: Record<string, string>
}

const policyFiles = [
  'docs/GLOSSARY.md',
  'docs/GLOSSARY.zh-TW.md',
  'scripts/data/mainland-terms.ts',
  'scripts/data/simplified-only.ts',
]
const json = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))
const tablePath = (root: string, lang: Lang, site: string): string =>
  join(root, 'public/dictionaries', lang, site + '.json')
function readTable(root: string, lang: Lang, site: string): Table {
  const path = tablePath(root, lang, site)
  return existsSync(path) ? (json(path) as Table) : {}
}
function collate(root: string, candidates: string[]): Packet {
  const rows: Row[] = []
  const sites = new Set(
    languages.flatMap((l) =>
      readdirSync(join(root, 'public/dictionaries', l))
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.slice(0, -5)),
    ),
  )
  if (!sites.has('colab')) throw Error('Register the Colab seed dictionary first')
  for (const site of [...sites].sort()) {
    const tables = languages.map((lang) => readTable(root, lang, site))
    const keys = new Set(tables.flatMap((t) => Object.keys(t)))
    if (site === 'colab') for (const key of candidates) keys.add(key)
    for (const key of [...keys].sort()) {
      if (site !== 'colab' && tables.every((t) => Object.hasOwn(t, key))) continue
      const translations: Values = {}
      languages.forEach((lang, i) => {
        if (Object.hasOwn(tables[i]!, key)) translations[lang] = tables[i]![key]
      })
      rows.push({ site, key, translations })
    }
  }
  const files = Object.fromEntries(policyFiles.map((p) => [p, readFileSync(join(root, p), 'utf8')]))
  return {
    rows,
    glossary: { 'zh-CN': files[policyFiles[0]!]!, 'zh-TW': files[policyFiles[1]!]! },
    termLists: {
      mainland: MAINLAND_TERMS,
      accepted: ACCEPTED_WORDS,
      simplifiedOnly: [...SIMPLIFIED_ONLY_CHARS].join(''),
    },
    policyHashes: Object.fromEntries(
      Object.entries(files).map(([file, s]) => [file, createHash('sha256').update(s).digest('hex')]),
    ),
  }
}

const placeholders = (s: string): string =>
  (s.match(/\$(?:\$|[1-9]\d?|&|<[^>]+>|\x60|')|\{\{[^{}]+\}\}|\{\d+\}|%(?:\d+\$)?[sd]/g) ?? []).sort().join('\0')
const margin = (s: string): string => JSON.stringify([s.match(/^\s*/u)![0], s.match(/\s*$/u)![0]])

/** Only parallel, unqualified columns are binding. Longer labels are reviewed in context. */
function glossaryTerms(markdown: string): Map<string, string> {
  const result = new Map<string, string>()
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('| ')) continue
    const columns = line.split('|')
    const keys = columns[1]?.trim().split(' / ')
    const terms = columns[2]?.trim().split(' / ')
    if (!keys || !terms || keys.length !== terms.length) continue
    keys.forEach((key, i) => {
      const term = terms[i]!
      const normalized = key.toLowerCase()
      if (/^[A-Za-z][A-Za-z -]*$/.test(key) && /^[\u3400-\u9fffA-Za-z -]+$/.test(term) && !result.has(normalized)) {
        result.set(normalized, term)
      }
    })
  }
  return result
}

export function validateAlignedValue(key: string, value: unknown, lang: Lang): asserts value is string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 400 ||
    [...value].some((c) => c.charCodeAt(0) < 32 && !key.includes(c))
  )
    throw Error('Invalid translation: ' + key)
  if (/^\s*(?:\{|\[)\s*["“]/u.test(value) || value.includes('~~~') || value.includes('```'))
    throw Error('Model returned structured text instead of a UI label: ' + key)
  if (placeholders(key) !== placeholders(value) || margin(key) !== margin(value))
    throw Error('Placeholder or whitespace mismatch: ' + key)
  for (const token of key.match(
    /(?<![A-Za-z0-9_])(?:T4|L4|A100|TPU|V\d+[a-z]?-?\d*|GitHub|Gist|Colab|Google Cloud Run|Python|Jupyter|\.ipynb|\.py)(?![A-Za-z0-9_])/g,
  ) ?? []) {
    if (!value.includes(token)) throw Error('Changed case-sensitive name: ' + token + ' in ' + key)
  }
  if (lang === 'zh-TW') {
    const text = ACCEPTED_WORDS.reduce((s, word) => s.replaceAll(word, ''), value)
    if (simplifiedChars(value).length || MAINLAND_TERMS.some(([word]) => text.includes(word)) || /[“”‘’]/.test(value)) {
      throw Error('Traditional Chinese policy mismatch: ' + key + ' → ' + value)
    }
  }
}

function stage(root: string, packet: Packet, reviewed: Row[], out: string): void {
  // The packet controls source spelling, literal case, identity and original draft.
  const wanted = new Map(packet.rows.map((r) => [JSON.stringify([r.site, r.key]), r]))
  const tables = new Map<string, Table>()
  const policies = new Map(Object.entries(packet.glossary).map(([l, md]) => [l, glossaryTerms(md)]))
  for (const file of policyFiles) {
    const hash = createHash('sha256')
      .update(readFileSync(join(root, file)))
      .digest('hex')
    if (packet.policyHashes[file] !== hash) throw Error('Policy changed since capture: ' + file)
  }
  for (const row of reviewed) {
    const id = JSON.stringify([row.site, row.key])
    const original = wanted.get(id)
    if (
      !original ||
      !/^[a-z0-9-]+$/.test(row.site) ||
      !row.key.trim() ||
      row.key.length > 200 ||
      ['__proto__', 'constructor', 'prototype'].includes(row.key)
    )
      throw Error('Unknown or duplicate source: ' + id)
    wanted.delete(id)
    for (const lang of languages) {
      const key = lang + '/' + row.site + '.json'
      let table = tables.get(key)
      if (!table) {
        table = readTable(root, lang, row.site)
        tables.set(key, table)
      }
      const previous = Object.hasOwn(table, row.key) ? table[row.key] : undefined
      if (previous !== original.translations[lang]) throw Error('Local dictionary changed since capture: ' + id)
      const value = row.translations[lang]
      validateAlignedValue(row.key, value, lang)
      const locked = policies.get(lang)?.get(row.key.toLowerCase())
      if (locked && value !== locked) throw Error('Glossary requires ' + locked + ' for ' + row.key)
      table[row.key] = value
    }
  }
  if (wanted.size) throw Error('Unreviewed rows: ' + wanted.size)
  if (existsSync(out) && readdirSync(out).length) throw Error('Use an empty staging directory')
  for (const [path, table] of tables) {
    const lang = path.split('/')[0]!
    mkdirSync(join(out, lang), { recursive: true })
    writeFileSync(
      join(out, path),
      JSON.stringify(Object.fromEntries(Object.entries(table).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))) + '\n',
    )
  }
}

if (import.meta.main) {
  const [mode, root, input, result, output] = process.argv.slice(2)
  if (!root || !input || !result)
    throw Error('Expected prepare <repo> <menu> <packet> or stage <repo> <packet> <reviewed> <output>')
  if (mode === 'prepare') {
    const menu = json(input) as { strings: string[] }
    if (!Array.isArray(menu.strings) || menu.strings.some((k) => typeof k !== 'string'))
      throw Error('Expected public UI strings')
    const packet = collate(resolve(root), menu.strings)
    writeFileSync(result, JSON.stringify(packet))
    process.stdout.write('Prepared ' + packet.rows.length + ' UI rows\n')
  } else if (mode === 'stage' && output) {
    stage(resolve(root), json(input) as Packet, (json(result) as { rows: Row[] }).rows, resolve(output))
  } else throw Error('Unknown command')
}
