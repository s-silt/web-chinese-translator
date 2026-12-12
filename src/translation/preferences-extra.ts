import type { TranslationModelConfig } from './config'
import { isApiType, isTemperature, requestOptionsCacheKey, type ApiType } from './request-options'

export type TranslationDisplayMode = 'replace' | 'bilingual'
export type BilingualStyle = 'subtle' | 'highlight' | 'underline'
export const DEFAULT_BILINGUAL_STYLE: BilingualStyle = 'subtle'
export const BILINGUAL_STYLES: readonly BilingualStyle[] = ['subtle', 'highlight', 'underline'] as const

export type InputTriggerMode = 'auto' | 'manual'
export const DEFAULT_INPUT_TRIGGER_MODE: InputTriggerMode = 'auto'
export const DEFAULT_INPUT_TRIGGER_HOTKEY = 'Alt+Enter'
export const INPUT_TRIGGER_HOTKEY_PRESETS = ['Alt+Enter', 'Ctrl+Enter', 'Alt+Shift+T', 'Ctrl+Shift+Y'] as const

export function isInputTriggerMode(value: unknown): value is InputTriggerMode {
  return value === 'auto' || value === 'manual'
}

export function isBilingualStyle(value: unknown): value is BilingualStyle {
  return value === 'subtle' || value === 'highlight' || value === 'underline'
}
export const DEFAULT_DISPLAY_MODE: TranslationDisplayMode = 'replace'

export type TranslationStyle = 'natural' | 'technical' | 'academic' | 'concise'
export const DEFAULT_TRANSLATION_STYLE: TranslationStyle = 'natural'

export const TRANSLATION_STYLES: readonly TranslationStyle[] = ['natural', 'technical', 'academic', 'concise'] as const
export const DISPLAY_MODES: readonly TranslationDisplayMode[] = ['replace', 'bilingual'] as const

export interface PromptGlossaryEntry {
  readonly source: string
  readonly target: string
}

export interface ModelProfile {
  readonly id: string
  readonly name: string
  readonly baseUrl: string
  readonly model: string
  readonly apiType: ApiType
  readonly temperature: number | null
}

export const MAX_PROMPT_GLOSSARY = 200
export const MAX_GLOSSARY_TERM_LENGTH = 120
export const MAX_MODEL_PROFILES = 20
export const MAX_PROFILE_NAME_LENGTH = 60
export const MAX_PROFILE_ID_LENGTH = 64

export function isDisplayMode(value: unknown): value is TranslationDisplayMode {
  return value === 'replace' || value === 'bilingual'
}

export function isTranslationStyle(value: unknown): value is TranslationStyle {
  return value === 'natural' || value === 'technical' || value === 'academic' || value === 'concise'
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function sanitizePromptGlossary(value: unknown): PromptGlossaryEntry[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: PromptGlossaryEntry[] = []
  for (const item of value) {
    if (!isPlainRecord(item)) continue
    if (typeof item.source !== 'string' || typeof item.target !== 'string') continue
    const source = item.source.trim().slice(0, MAX_GLOSSARY_TERM_LENGTH)
    const target = item.target.trim().slice(0, MAX_GLOSSARY_TERM_LENGTH)
    if (source === '' || target === '') continue
    const key = source.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push({ source, target })
    if (result.length >= MAX_PROMPT_GLOSSARY) break
  }
  return result
}

export function isPromptGlossaryList(value: unknown): value is PromptGlossaryEntry[] {
  if (!Array.isArray(value) || value.length > MAX_PROMPT_GLOSSARY) return false
  return value.every(
    (item) =>
      isPlainRecord(item) &&
      typeof item.source === 'string' &&
      typeof item.target === 'string' &&
      item.source.trim().length > 0 &&
      item.source.trim().length <= MAX_GLOSSARY_TERM_LENGTH &&
      item.target.trim().length > 0 &&
      item.target.trim().length <= MAX_GLOSSARY_TERM_LENGTH,
  )
}

export function sanitizeModelProfiles(
  value: unknown,
  normalizeBaseUrl: (url: string) => string,
  clampModel: (model: string) => string,
): ModelProfile[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: ModelProfile[] = []
  for (const item of value) {
    if (!isPlainRecord(item)) continue
    if (typeof item.id !== 'string' || typeof item.name !== 'string') continue
    const id = item.id.trim().slice(0, MAX_PROFILE_ID_LENGTH)
    const name = item.name.trim().slice(0, MAX_PROFILE_NAME_LENGTH)
    const baseUrl = typeof item.baseUrl === 'string' ? normalizeBaseUrl(item.baseUrl) : ''
    const model = typeof item.model === 'string' ? clampModel(item.model) : ''
    if (id === '' || name === '' || baseUrl === '' || model === '' || seen.has(id)) continue
    seen.add(id)
    result.push({
      id,
      name,
      baseUrl,
      model,
      apiType: isApiType(item.apiType) ? item.apiType : 'chat-completions',
      temperature: isTemperature(item.temperature) ? item.temperature : null,
    })
    if (result.length >= MAX_MODEL_PROFILES) break
  }
  return result
}

export function isModelProfileList(value: unknown): value is ModelProfile[] {
  if (!Array.isArray(value) || value.length > MAX_MODEL_PROFILES) return false
  return value.every(
    (item) =>
      isPlainRecord(item) &&
      typeof item.id === 'string' &&
      item.id.trim().length > 0 &&
      item.id.trim().length <= MAX_PROFILE_ID_LENGTH &&
      typeof item.name === 'string' &&
      item.name.trim().length > 0 &&
      item.name.trim().length <= MAX_PROFILE_NAME_LENGTH &&
      typeof item.baseUrl === 'string' &&
      typeof item.model === 'string' &&
      (item.apiType === undefined || isApiType(item.apiType)) &&
      (item.temperature === undefined || item.temperature === null || isTemperature(item.temperature)),
  )
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 仅返回当前待译文本里实际命中的术语条目，避免将整份术语表无意义注入每次请求。 */
export function findMatchedGlossaryEntries(
  entries: readonly PromptGlossaryEntry[] | undefined,
  texts: readonly string[],
  limit = 40,
): PromptGlossaryEntry[] {
  if (!entries || entries.length === 0 || texts.length === 0) return []
  const combined = texts.join('\n')
  const matched: PromptGlossaryEntry[] = []
  for (const entry of entries) {
    const isAsciiWord = /^[A-Za-z0-9_-]+$/.test(entry.source)
    const pattern = isAsciiWord
      ? new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(entry.source)}(?![A-Za-z0-9_-])`, 'i')
      : new RegExp(escapeRegExp(entry.source), 'i')
    if (pattern.test(combined)) {
      matched.push(entry)
      if (matched.length >= limit) break
    }
  }
  return matched
}

/** 计算术语表确定性签名，用于区分缓存与检测配置变更。 */
export function glossarySignature(entries: readonly PromptGlossaryEntry[] | undefined): string {
  if (!entries || entries.length === 0) return ''
  return JSON.stringify(entries.map((item) => JSON.stringify([item.source.toLowerCase(), item.target])).sort())
}

export function translationOptionsCacheKey(config: TranslationModelConfig): Promise<string> {
  const style = config.translationStyle ?? DEFAULT_TRANSLATION_STYLE
  const glossary = glossarySignature(config.promptGlossary)
  const extra = style === DEFAULT_TRANSLATION_STYLE && glossary === '' ? undefined : [style, glossary]
  return requestOptionsCacheKey(config, extra)
}

type GlossaryImport =
  | { ok: true; entries: PromptGlossaryEntry[] }
  | { ok: false; reason: 'invalid'; line: number }
  | { ok: false; reason: 'empty' | 'limit' }

const glossarySeparator = /=>|->|(?<!=)=(?!=)|＝|→|：|,/
const glossaryDividerRow = /^\|(?:\s*:?-+:?\s*\|)+\s*$/
const glossaryTableRow = /^\|([^|]*)\|([^|]*)\|$/
const glossaryHeaderWords: ReadonlySet<string> = new Set([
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

function isGlossaryHeaderBeforeDivider(lines: readonly string[], index: number, md: RegExpExecArray): boolean {
  let dividerIndex = -1
  for (let i = index + 1; i < lines.length; i += 1) {
    const t = lines[i]!.trim()
    if (!t) continue
    if (glossaryDividerRow.test(t)) dividerIndex = i
    break
  }
  if (dividerIndex === -1) return false
  for (let i = dividerIndex + 1; i < lines.length; i += 1) {
    const t = lines[i]!.trim()
    if (!t) continue
    if (glossaryTableRow.test(t)) return true
    break
  }
  return glossaryHeaderWords.has(md[1]!.trim().toLowerCase()) && glossaryHeaderWords.has(md[2]!.trim().toLowerCase())
}

function parseGlossaryLine(line: string): PromptGlossaryEntry | undefined {
  if (line.startsWith('["')) {
    try {
      const pair: unknown = JSON.parse(line)
      if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string') {
        return { source: pair[0].trim(), target: pair[1].trim() }
      }
    } catch {
      /* Invalid JSON is reported with the original line number. */
    }
    return undefined
  }
  const md = glossaryTableRow.exec(line)
  if (md) {
    return { source: md[1]!.trim(), target: md[2]!.trim() }
  }
  // First operator followed by whitespace (excluding prose `：` and trailing arrows before ` = `) wins.
  const match = /(?:=>|->|(?<!=)=(?!=)|＝|→)(?=\s)(?!\s*=\s)/.exec(line) ?? glossarySeparator.exec(line)
  if (!match) return undefined
  return { source: line.slice(0, match.index).trim(), target: line.slice(match.index + match[0].length).trim() }
}

/** Reject the entire import on a bad row so the user can correct the original draft. */
export function parseGlossaryBulkText(raw: string): GlossaryImport {
  const entries = new Map<string, PromptGlossaryEntry>()
  const lines = raw.split(/\r\n?|\n/)
  for (const [index, line] of lines.entries()) {
    const trimmedLine = line.trim()
    if (!trimmedLine || glossaryDividerRow.test(trimmedLine)) continue
    // Spreadsheet rows have exactly two cells. Split before trimming so a missing cell stays visible.
    const cells = line.split('\t')
    const first = cells[0]!.trim()
    let entry: PromptGlossaryEntry | undefined
    if (cells.length === 2) {
      // A spaced operator before the tab is an explicit separator, as in "release =<tab>发行版".
      entry = { source: first.replace(/\s+(?:=>|->|=|＝|→|：)$/, ''), target: cells[1]!.trim() }
    } else if (/^#(?:\s|$)/.test(first) && !first.startsWith('["')) {
      continue
    } else if (cells.length === 1) {
      if (first.startsWith('#') && !glossarySeparator.test(first)) continue
      const md = glossaryTableRow.exec(first)
      if (md && isGlossaryHeaderBeforeDivider(lines, index, md)) continue
      entry = parseGlossaryLine(first)
    }
    if (
      !entry ||
      !entry.source ||
      !entry.target ||
      entry.source.length > MAX_GLOSSARY_TERM_LENGTH ||
      entry.target.length > MAX_GLOSSARY_TERM_LENGTH
    ) {
      return { ok: false, reason: 'invalid', line: index + 1 }
    }
    const key = entry.source.toLowerCase()
    if (!entries.has(key)) entries.set(key, entry)
    if (entries.size > MAX_PROMPT_GLOSSARY) return { ok: false, reason: 'limit' }
  }
  return entries.size ? { ok: true, entries: [...entries.values()] } : { ok: false, reason: 'empty' }
}

/** Keep ordinary rows readable. A JSON pair preserves literal separators, comments and newlines. */
export function formatGlossaryBulkText(entries: readonly PromptGlossaryEntry[]): string {
  return entries
    .map(({ source, target }) => {
      const row = `${source} = ${target}`
      const check = parseGlossaryBulkText(row)
      if (
        !check.ok ||
        check.entries.length !== 1 ||
        check.entries[0]?.source !== source ||
        check.entries[0]?.target !== target ||
        JSON.stringify(row) !== `"${row}"`
      ) {
        return JSON.stringify([source, target])
      }
      return row
    })
    .join('\n')
}
