import { storage } from 'wxt/utils/storage'
import { normalizeExcludedHost } from './page-policy'
import type { FixedDictionary } from './dictionaries/index'

export interface CustomDictionary extends FixedDictionary {
  readonly enabled: boolean
}

export interface CustomDictionaryDraft {
  readonly label: string
  readonly hosts: readonly string[]
  readonly entries: Readonly<Record<string, string>>
  readonly enabled?: boolean
}

export const customDictionariesItem = storage.defineItem<readonly CustomDictionary[]>('local:customDictionaries', {
  fallback: [],
})

export const LIMITS = {
  dictionaries: 20,
  hosts: 10,
  entries: 2000,
  keyLength: 200,
  valueLength: 400,
} as const

const CUSTOM_ID = /^custom:[a-zA-Z0-9-]{4,40}$/

// 词典主机必须指向具体站点：单标签（如 com）会把整份词典铺到整个顶级域，
// 常见公共后缀（co.uk、github.io 等）同理；导入或手填时一律拒绝。
const DICTIONARY_PUBLIC_SUFFIXES: ReadonlySet<string> = new Set([
  'ac.uk',
  'co.uk',
  'gov.uk',
  'me.uk',
  'net.uk',
  'nhs.uk',
  'org.uk',
  'sch.uk',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'ac.nz',
  'co.nz',
  'net.nz',
  'org.nz',
  'ac.za',
  'co.za',
  'gov.za',
  'net.za',
  'org.za',
  'ac.jp',
  'co.jp',
  'ed.jp',
  'go.jp',
  'gr.jp',
  'ne.jp',
  'or.jp',
  'ac.cn',
  'com.cn',
  'edu.cn',
  'gov.cn',
  'net.cn',
  'org.cn',
  'com.hk',
  'edu.hk',
  'gov.hk',
  'net.hk',
  'org.hk',
  'com.tw',
  'gov.tw',
  'net.tw',
  'org.tw',
  'co.kr',
  'ne.kr',
  'or.kr',
  're.kr',
  'com.sg',
  'edu.sg',
  'gov.sg',
  'net.sg',
  'org.sg',
  'per.sg',
  'com.my',
  'edu.my',
  'gov.my',
  'net.my',
  'org.my',
  'ac.id',
  'co.id',
  'go.id',
  'or.id',
  'sch.id',
  'web.id',
  'com.br',
  'edu.br',
  'gov.br',
  'net.br',
  'org.br',
  'com.mx',
  'edu.mx',
  'gob.mx',
  'net.mx',
  'org.mx',
  'com.ar',
  'gob.ar',
  'net.ar',
  'org.ar',
  'com.co',
  'edu.co',
  'gov.co',
  'net.co',
  'org.co',
  'com.tr',
  'com.sa',
  'com.ae',
  'ac.il',
  'co.il',
  'gov.il',
  'org.il',
  'co.ke',
  'ac.ke',
  'go.ke',
  'or.ke',
  'ne.ke',
  'com.eg',
  'com.ng',
  'github.io',
  'gitlab.io',
  'bitbucket.io',
  'pages.dev',
  'workers.dev',
  'web.app',
  'firebaseapp.com',
  'vercel.app',
  'netlify.app',
  'herokuapp.com',
  'onrender.com',
  'fly.dev',
  'surge.sh',
  'glitch.me',
  'repl.co',
  'replit.app',
  'blogspot.com',
  'wordpress.com',
  'wixsite.com',
  'weebly.com',
  'tripod.com',
  'angelfire.com',
  'readthedocs.io',
  'pythonanywhere.com',
])

// ccTLD 下的二级后缀（co.uk、com.cn、or.jp 等）未必都在上表，按模式一并拒绝。
const CCTLD_SECOND_LEVEL = /^(?:ac|co|com|edu|gov|mil|net|or|ne|go|gob|org)\.[a-z]{2}$/

export interface InvalidEntryLine {
  readonly line: number
  readonly text: string
}

export function normalizeDictionaryHost(value: string): string {
  const trimmed = value
    .trim()
    .replace(/^['"`“”‘’]+|['"`“”‘’]+$/g, '')
    .trim()
  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed
  const host = normalizeExcludedHost(candidate)
  if (host === '' || !host.includes('.') || DICTIONARY_PUBLIC_SUFFIXES.has(host) || CCTLD_SECOND_LEVEL.test(host)) {
    return ''
  }
  return host
}

/** 支持直接粘贴完整网址或以中英文逗号、顿号、分号、空白、换行分隔的多个域名/网址，提取去重标准域名。 */
export function parseDictionaryHostInput(raw: string): string[] {
  const hosts: string[] = []
  for (const token of raw.split(/[\s,，、;；]+/)) {
    if (token === '') continue
    const host = normalizeDictionaryHost(token)
    if (host !== '' && !hosts.includes(host)) {
      hosts.push(host)
    }
  }
  return hosts
}

export function newCustomDictionaryId(): string {
  return `custom:${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sanitizeHosts(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const hosts: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const host = normalizeDictionaryHost(item)
    if (host === '' || hosts.includes(host)) continue
    hosts.push(host)
    if (hosts.length >= LIMITS.hosts) break
  }
  return hosts
}

function setOwnEntry(target: Record<string, string>, key: string, value: string): boolean {
  const existed = Object.prototype.hasOwnProperty.call(target, key)
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  })
  return !existed
}

function sanitizeEntries(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  const entries: Record<string, string> = {}
  let count = 0
  for (const [key, translated] of Object.entries(value)) {
    if (typeof translated !== 'string') continue
    const source = key.trim()
    const target = translated.trim()
    if (source === '' || target === '') continue
    if (source.length > LIMITS.keyLength || target.length > LIMITS.valueLength) continue
    if (count >= LIMITS.entries && !Object.prototype.hasOwnProperty.call(entries, source)) continue
    if (setOwnEntry(entries, source, target)) count += 1
  }
  return entries
}

/** 丢弃非法项；主机名与词条超限按 LIMITS 截断；id 不合法则丢弃。 */
export function sanitizeCustomDictionaries(value: unknown): CustomDictionary[] {
  if (!Array.isArray(value)) return []
  const dictionaries: CustomDictionary[] = []
  const seen = new Set<string>()
  for (const item of value.slice(0, LIMITS.dictionaries)) {
    if (!isRecord(item)) continue
    const { id, label, hosts, entries, enabled } = item
    if (typeof id !== 'string' || !CUSTOM_ID.test(id) || seen.has(id)) continue
    seen.add(id)
    dictionaries.push({
      id,
      label: typeof label === 'string' ? label.trim().slice(0, 80) : '',
      hosts: sanitizeHosts(hosts),
      entries: sanitizeEntries(entries),
      enabled: enabled === true,
    })
  }
  return dictionaries
}

const MD_TABLE_DIVIDER = /^\|(?:\s*:?-+:?\s*\|)+\s*$/
const MD_TABLE_ROW = /^\|([^|]*)\|([^|]*)\|$/
const MD_HEADER_WORDS: ReadonlySet<string> = new Set([
  'source',
  'target',
  'term',
  'translation',
  'original',
  'translated',
  'key',
  'value',
  'en',
  'zh',
  'english',
  'chinese',
  '原文',
  '译文',
  '譯文',
  '源词',
  '源詞',
  '目标',
  '目標',
  '术语',
  '術語',
  '英文',
  '中文',
])
const ENTRY_WS_OP = /(?:=>|->|(?<!=)=(?!=)|＝|→)(?=\s)(?!\s*=\s)|(?<=\s)(?:=>|->|(?<!=)=(?!=)|＝|→)(?!\s*=\s)/
const ENTRY_COLON_WS_OP = /\s：\s(?!=\s)/
const ENTRY_OPERATOR = /=>|->|＝|→|：|(?<!=)=(?!=)/

function isMarkdownHeaderBeforeDivider(lines: readonly string[], index: number, mdMatch: RegExpExecArray): boolean {
  const findNextNonEmpty = (from: number): string | undefined => {
    for (let i = from; i < lines.length; i += 1) {
      const t = lines[i]!.trim()
      if (t !== '') return t
    }
    return undefined
  }
  let dividerIndex = -1
  for (let i = index + 1; i < lines.length; i += 1) {
    const t = lines[i]!.trim()
    if (t === '') continue
    if (MD_TABLE_DIVIDER.test(t)) dividerIndex = i
    break
  }
  if (dividerIndex === -1) return false
  const afterDivider = findNextNonEmpty(dividerIndex + 1)
  if (afterDivider !== undefined && MD_TABLE_ROW.test(afterDivider)) return true
  const c1 = mdMatch[1]!.trim().toLowerCase()
  const c2 = mdMatch[2]!.trim().toLowerCase()
  return MD_HEADER_WORDS.has(c1) && MD_HEADER_WORDS.has(c2)
}

function parseSingleEntryLine(
  line: string,
  trimmed: string,
  lines?: readonly string[],
  index?: number,
): { source: string; target: string } | 'skip' | undefined {
  if (trimmed === '' || MD_TABLE_DIVIDER.test(trimmed)) return 'skip'
  const cells = line.split('\t')
  if (cells.length === 2) {
    return {
      source: cells[0]!.trim().replace(/\s+(?:=>|->|=|＝|→|：)$/, ''),
      target: cells[1]!.trim(),
    }
  }
  if (cells.length > 2) {
    return /^#(?:\s|$)/.test(cells[0]!.trim()) ? 'skip' : undefined
  }
  if (trimmed.startsWith('["')) {
    try {
      const pair: unknown = JSON.parse(trimmed)
      if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string') {
        return { source: pair[0].trim(), target: pair[1].trim() }
      }
    } catch {
      return undefined
    }
    return undefined
  }
  if (/^#(?:\s|$)/.test(trimmed) || (trimmed.startsWith('#') && !ENTRY_OPERATOR.test(trimmed))) {
    return 'skip'
  }
  const md = MD_TABLE_ROW.exec(trimmed)
  if (md !== null) {
    if (lines !== undefined && index !== undefined && isMarkdownHeaderBeforeDivider(lines, index, md)) {
      return 'skip'
    }
    return { source: md[1]!.trim(), target: md[2]!.trim() }
  }
  const match = ENTRY_WS_OP.exec(line) ?? ENTRY_COLON_WS_OP.exec(line) ?? ENTRY_OPERATOR.exec(line)
  if (match === null) return undefined
  return {
    source: line.slice(0, match.index).trim(),
    target: line.slice(match.index + match[0].length).trim(),
  }
}

/** 解析词条行（支持 =、= 两侧无空格、->、=>、全角 ＝/：/→、TSV 两列、Markdown 表格行）；空行/注释/表头及分隔行忽略，非法行进 invalid。 */
export function parseEntryLines(text: string): {
  entries: Record<string, string>
  invalid: string[]
  invalidLines: InvalidEntryLine[]
} {
  const entries: Record<string, string> = {}
  const invalid: string[] = []
  const invalidLines: InvalidEntryLine[] = []
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    const parsed = parseSingleEntryLine(line, line.trim(), lines, index)
    if (parsed === 'skip') continue
    if (
      parsed === undefined ||
      parsed.source === '' ||
      parsed.target === '' ||
      parsed.source.length > LIMITS.keyLength ||
      parsed.target.length > LIMITS.valueLength
    ) {
      invalid.push(line)
      invalidLines.push({ line: index + 1, text: line })
      continue
    }
    setOwnEntry(entries, parsed.source, parsed.target)
  }
  return { entries, invalid, invalidLines }
}

export function stripInvalidEntryLines(text: string): string {
  const { invalidLines } = parseEntryLines(text)
  if (invalidLines.length === 0) return text
  const badNumbers = new Set(invalidLines.map((item) => item.line))
  return text
    .split(/\r?\n/)
    .filter((_, index) => !badNumbers.has(index + 1))
    .join('\n')
}

export function serializeEntryLines(entries: Readonly<Record<string, string>>): string {
  const oneLine = (value: string): string => value.replace(/[\r\n]+/g, ' ').trim()
  return Object.entries(entries)
    .map(([rawSource, rawTarget]) => {
      const source = oneLine(rawSource)
      const target = oneLine(rawTarget)
      const plain = `${source} = ${target}`
      const roundTrip = parseEntryLines(plain)
      if (
        roundTrip.invalid.length === 0 &&
        Object.keys(roundTrip.entries).length === 1 &&
        roundTrip.entries[source] === target &&
        JSON.stringify(plain) === `"${plain}"`
      ) {
        return plain
      }
      return JSON.stringify([source, target])
    })
    .join('\n')
}

const ENTRY_ALIAS_PAIRS = [
  ['source', 'target'],
  ['en', 'zh'],
  ['key', 'value'],
  ['from', 'to'],
  ['term', 'translation'],
  ['original', 'translated'],
] as const

const HOST_ALIAS_FIELDS = ['hosts', 'host', 'domains', 'domain', 'urls', 'url'] as const

function unwrapJsonInput(raw: string): string {
  let s = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
  s = s.trim()
  if (s.startsWith('```') && s.endsWith('```') && s.length >= 6) {
    const nl = s.indexOf('\n')
    if (nl > 0 && nl < s.length - 3) {
      const tag = s.slice(3, nl).trim().toLowerCase()
      if (tag === '' || tag === 'json' || tag === 'jsonc' || tag === 'json5') {
        s = s.slice(nl + 1, -3).trim()
      }
    } else if (nl === -1) {
      s = s.slice(3, -3).trim()
    }
  }
  return s
}

function cleanRelaxedJson(input: string): string {
  let pass1 = ''
  let mode: 'none' | 'ascii' | 'smart' = 'none'
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!
    if (mode === 'none') {
      if (ch === '"') {
        mode = 'ascii'
        pass1 += '"'
      } else if (ch === '“' || ch === '”') {
        mode = 'smart'
        pass1 += '"'
      } else if (ch === '/' && input[i + 1] === '/') {
        i += 2
        while (i < input.length && input[i] !== '\n' && input[i] !== '\r') i += 1
        if (i < input.length) pass1 += input[i]!
      } else if (ch === '/' && input[i + 1] === '*') {
        i += 2
        while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i += 1
        i += 1
      } else {
        pass1 += ch
      }
    } else if (mode === 'ascii') {
      if (ch === '\\' && i + 1 < input.length) {
        pass1 += ch + input[i + 1]!
        i += 1
      } else if (ch === '"') {
        mode = 'none'
        pass1 += '"'
      } else {
        pass1 += ch
      }
    } else {
      if (ch === '\\' && i + 1 < input.length) {
        pass1 += ch + input[i + 1]!
        i += 1
      } else if (ch === '”' || ch === '“') {
        mode = 'none'
        pass1 += '"'
      } else if (ch === '"') {
        pass1 += '\\"'
      } else {
        pass1 += ch
      }
    }
  }

  let pass2 = ''
  let inStr = false
  for (let i = 0; i < pass1.length; i += 1) {
    const ch = pass1[i]!
    if (inStr) {
      if (ch === '\\' && i + 1 < pass1.length) {
        pass2 += ch + pass1[i + 1]!
        i += 1
      } else {
        if (ch === '"') inStr = false
        pass2 += ch
      }
      continue
    }
    if (ch === '"') {
      inStr = true
      pass2 += ch
      continue
    }
    if (ch === ',') {
      let j = i + 1
      while (j < pass1.length && (pass1[j] === ' ' || pass1[j] === '\t' || pass1[j] === '\r' || pass1[j] === '\n')) {
        j += 1
      }
      if (pass1[j] === '}' || pass1[j] === ']') continue
    }
    pass2 += ch
  }
  return pass2
}

function sanitizeEntriesFlexible(value: unknown): Record<string, string> {
  if (isRecord(value)) return sanitizeEntries(value)
  if (!Array.isArray(value)) return {}
  const entries: Record<string, string> = {}
  let count = 0
  for (const item of value) {
    let rawSource: string | undefined
    let rawTarget: string | undefined
    if (Array.isArray(item) && item.length === 2 && typeof item[0] === 'string' && typeof item[1] === 'string') {
      rawSource = item[0]
      rawTarget = item[1]
    } else if (isRecord(item)) {
      for (const [kField, vField] of ENTRY_ALIAS_PAIRS) {
        if (typeof item[kField] === 'string' && typeof item[vField] === 'string') {
          rawSource = item[kField] as string
          rawTarget = item[vField] as string
          break
        }
      }
    }
    if (rawSource === undefined || rawTarget === undefined) continue
    const source = rawSource.trim()
    const target = rawTarget.trim()
    if (source === '' || target === '') continue
    if (source.length > LIMITS.keyLength || target.length > LIMITS.valueLength) continue
    if (count >= LIMITS.entries && !Object.prototype.hasOwnProperty.call(entries, source)) continue
    if (setOwnEntry(entries, source, target)) count += 1
  }
  return entries
}

const HOST_ALIAS_SET: ReadonlySet<string> = new Set(HOST_ALIAS_FIELDS)

function extractHostsFlexible(
  record: Record<string, unknown>,
  hasEntriesField: boolean,
): {
  hosts: string[]
  hasHostField: boolean
} {
  const hosts: string[] = []
  let hasHostField = false
  const pushHost = (candidate: string): boolean => {
    const parsed = parseDictionaryHostInput(candidate)
    if (parsed.length === 0) return false
    for (const h of parsed) {
      if (!hosts.includes(h) && hosts.length < LIMITS.hosts) hosts.push(h)
    }
    return true
  }
  for (const [field, raw] of Object.entries(record)) {
    if (!HOST_ALIAS_SET.has(field)) continue
    if (Array.isArray(raw)) {
      hasHostField = true
      for (const item of raw) {
        if (typeof item === 'string') pushHost(item)
      }
    } else if (typeof raw === 'string') {
      const matched = pushHost(raw)
      if (matched || hasEntriesField || field === 'hosts') {
        hasHostField = true
      }
    }
  }
  return { hosts, hasHostField }
}

function normalizeFallbackLabel(fallbackName?: string): string {
  if (typeof fallbackName !== 'string') return ''
  return fallbackName
    .trim()
    .replace(/\.json[c5]?$/i, '')
    .trim()
    .slice(0, 80)
}

/** 接受完整词典形状、AI 数组对、常见域名别名及纯 {原文:译文}，自动容错 BOM/围栏/注释/尾逗号/智能弯引号。 */
export function parseDictionaryJson(text: string, fallbackName?: string): CustomDictionaryDraft | undefined {
  const unwrapped = unwrapJsonInput(text)
  if (unwrapped === '') return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(unwrapped)
  } catch {
    try {
      parsed = JSON.parse(cleanRelaxedJson(unwrapped))
    } catch {
      return undefined
    }
  }
  const fileFallback = normalizeFallbackLabel(fallbackName)
  if (Array.isArray(parsed)) {
    const entries = sanitizeEntriesFlexible(parsed)
    if (Object.keys(entries).length === 0) return undefined
    return { label: fileFallback, hosts: [], entries }
  }
  if (!isRecord(parsed)) return undefined
  const hasEntriesField = isRecord(parsed.entries) || Array.isArray(parsed.entries)
  const { hosts, hasHostField } = extractHostsFlexible(parsed, hasEntriesField)
  if (hasHostField || hasEntriesField) {
    let rawEntries: unknown = parsed.entries
    if (!hasEntriesField) {
      const copy: Record<string, unknown> = {}
      const metaKeys = new Set<string>(['label', 'enabled', ...HOST_ALIAS_FIELDS])
      for (const [k, v] of Object.entries(parsed)) {
        if (!metaKeys.has(k)) copy[k] = v
      }
      rawEntries = copy
    }
    const entries = sanitizeEntriesFlexible(rawEntries)
    if (Object.keys(entries).length === 0) return undefined
    const explicitLabel = typeof parsed.label === 'string' ? parsed.label.trim().slice(0, 80) : ''
    return {
      label: explicitLabel || fileFallback || (hosts[0] ?? ''),
      hosts,
      entries,
      enabled: parsed.enabled === true ? true : undefined,
    }
  }
  const entries = sanitizeEntries(parsed)
  if (Object.keys(entries).length === 0) return undefined
  return { label: fileFallback, hosts: [], entries }
}

export function serializeDictionary(dictionary: CustomDictionary): string {
  return JSON.stringify(
    {
      label: dictionary.label,
      hosts: dictionary.hosts,
      enabled: dictionary.enabled,
      entries: dictionary.entries,
    },
    null,
    2,
  )
}

export async function getCustomDictionaries(): Promise<CustomDictionary[]> {
  return sanitizeCustomDictionaries(await customDictionariesItem.getValue())
}

export async function setCustomDictionaries(value: readonly CustomDictionary[]): Promise<CustomDictionary[]> {
  const next = sanitizeCustomDictionaries([...value])
  await customDictionariesItem.setValue(next)
  return next
}

export function watchCustomDictionaries(callback: (dictionaries: CustomDictionary[]) => void): () => void {
  return customDictionariesItem.watch((value) => {
    callback(sanitizeCustomDictionaries(value))
  })
}
