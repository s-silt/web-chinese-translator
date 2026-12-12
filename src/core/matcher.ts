import { generalizeKey, keyMatches, NUM_SLOT, patternKey, patternRegExp, SLOT } from './inline-key'
import { createRegExpLookup, type RegExpLookup } from './regexp-index'
import { addEntries, type Table } from './table'
import { hasFullPunctEnd, hasFullPunctStart, hasLatin, isSpaceCode, normalizeText } from './text'
import type { AttributeRule, InlineRule, LabelPart, LocaleBundle, PageKey, RegExpReplacer, RegExpRule } from './types'

export { hasLatin, normalizeText }

const DEFAULT_MAX_CACHE_SIZE = 5000
const MAX_CACHE_KEY_LEN = 512
const MAX_FAST_TRANSLATE_LEN = 4096
/** 多句文本的句子边界：句末的 . ! ? 后接空白、下一句以大写字母开头 */
const SENTENCE_BREAK_RE = /(?<=[.!?])\s+(?=[A-Z])/
const HAS_SENTENCE_BREAK_RE = /[.!?]\s+[A-Z]/
/**
 * 句末多出的一个句点：服务器把几条错误信息用「. 」拼成一段时，本身以 . ! ? 结尾的那条后面会多一个句点
 * （Domain is not a valid public domain.. Domain is is properly formatted.），查词条时再去掉；省略号（Loading...）照原样先查
 */
const EXTRA_PERIOD_RE = /[.!?]\.$/
/** 按句翻译的句数上限：更长的多是用户内容或说明文字，整段没有词条就不拆 */
const MAX_SENTENCES = 6
const GLOBAL_STATIC_MAP_CACHE = new WeakMap<LocaleBundle, Map<string, string>>()
const GLOBAL_EXACT_CACHE = new WeakMap<LocaleBundle, ExactTable | null>()

export interface MatcherOptions {
  /**
   * 用户自定义词条，优先于内置词条与正则（属性规则、行内句由调用方先查，命中时不查词条）；
   * 标签区域不参与（见 translateLabel）
   */
  readonly custom?: Readonly<Record<string, string>>
  /** 每个页面范围的缓存上限 */
  readonly maxCacheSize?: number
}

export interface Matcher {
  /** 翻译已规范化的文本；未命中返回 undefined */
  translate(text: string, pages: readonly PageKey[]): string | undefined
  /** 翻译原始文本并保留首尾空白（译文那一端是全角标点时不保留）；未命中返回 undefined */
  translateRaw(raw: string, pages: readonly PageKey[]): string | undefined
  /** 指定页面范围的额外忽略选择器 */
  ignoreSelectors(pages: readonly PageKey[]): readonly string[]
  /** 指定页面范围的属性规则：越具体的页面类型越靠前 */
  attributeRules(pages: readonly PageKey[]): readonly AttributeRule[]
  /** 行内句：key 为句型键（见 inline-key），返回用 {} 标出槽位的译文；未命中返回 undefined */
  translateInline(key: string, pages: readonly PageKey[]): string | undefined
  /** 指定页面范围内有无行内句规则 */
  hasInline(pages: readonly PageKey[]): boolean
  /** 指定页面范围的整段合并选择器 */
  mergeSelectors(pages: readonly PageKey[]): readonly string[]
  translateLabel(raw: string, part: LabelPart): string | undefined
  /** 有无名称表、说明表、预置列表名条目或标签正则 */
  hasLabels(): boolean
}

/** 行内句的字符串句型 */
interface InlineEntry {
  readonly key: string
  readonly numeric: number
  readonly translation: string | RegExpReplacer
}

interface CompiledPage {
  readonly scopedSources: Table[]
  scoped?: Map<string, string>
  readonly regexp: RegExpRule[]
  readonly ignore: string[]
  readonly attributeRules: AttributeRule[]
  readonly inlineStrings: Map<string, readonly InlineEntry[]>
  readonly inlineRules: RegExpRule[]
  readonly mergeText: string[]
}

interface ExactTable {
  readonly map: Map<string, string>
  readonly minLen: number
  readonly maxLen: number
  readonly bloom: Uint32Array
  readonly bloomMask: number
}

interface CompiledInlinePage {
  readonly strings: Map<string, readonly InlineEntry[]> | null
  readonly lookup: RegExpLookup | null
  readonly rules: readonly RegExpRule[] | null
  readonly bijection: boolean
}

interface CompiledScope {
  readonly scope: readonly PageKey[]
  exact?: ExactTable | null
  regexp?: RegExpLookup | null
  missTailRe?: RegExp | null
  inlinePages?: readonly CompiledInlinePage[] | null
  readonly textCache: Map<string, string | null> | null
  readonly inlineCache: Map<string, string | null> | null
}

function exactHash(s: string, len: number): number {
  const mid = len >>> 1
  let h = Math.imul(len ^ (s.charCodeAt(0) << 6) ^ s.charCodeAt(len - 1), 0x9e3779b1)
  h = Math.imul(h ^ (s.charCodeAt(1) << 11) ^ (s.charCodeAt(len - 2) << 5) ^ s.charCodeAt(mid), 0x85ebca6b)
  return h ^ (h >>> 15)
}

function buildExactTable(map: Map<string, string>): ExactTable | null {
  if (map.size === 0) return null
  let minLen = Infinity
  let maxLen = 0
  const bloomWords = map.size > 4096 ? 16384 : map.size > 512 ? 2048 : 512
  const bloomMask = (bloomWords << 5) - 1
  const bloom = new Uint32Array(bloomWords)
  map.forEach((_value, key) => {
    const len = key.length
    if (len === 0) {
      minLen = 0
      return
    }
    if (len < minLen) minLen = len
    if (len > maxLen) maxLen = len
    if (len >= 2) {
      const h = exactHash(key, len)
      const b1 = h & bloomMask
      const b2 = (h >>> 15) & bloomMask
      bloom[b1 >>> 5]! |= 1 << (b1 & 31)
      bloom[b2 >>> 5]! |= 1 << (b2 & 31)
    }
  })
  return { map, minLen, maxLen, bloom, bloomMask }
}

function lookupExact(table: ExactTable | null, text: string): string | undefined {
  if (table === null) return undefined
  const len = text.length
  if (len < table.minLen || len > table.maxLen) return undefined
  if (len >= 2) {
    const h = exactHash(text, len)
    const mask = table.bloomMask
    const b1 = h & mask
    if ((table.bloom[b1 >>> 5]! & (1 << (b1 & 31))) === 0) return undefined
    const b2 = (h >>> 15) & mask
    if ((table.bloom[b2 >>> 5]! & (1 << (b2 & 31))) === 0) return undefined
  }
  return table.map.get(text)
}

function scopedOf(page: CompiledPage): Map<string, string> {
  if (page.scoped) return page.scoped
  const scoped = new Map<string, string>()
  for (const source of page.scopedSources) addEntries(scoped, source)
  page.scoped = scoped
  return scoped
}

function compileCustom(custom: Readonly<Record<string, string>> | undefined): Map<string, string> {
  const map = new Map<string, string>()
  for (const [key, value] of Object.entries(custom ?? {})) {
    const normalized = normalizeText(key)
    if (normalized && value.trim()) map.set(normalized, value)
  }
  return map
}

/** 加上原文开头的空白；译文以全角标点开头时不加 */
export function withLeading(raw: string, result: string): string {
  if (hasFullPunctStart(result)) return result
  let i = 0
  while (i < raw.length && isSpaceCode(raw.charCodeAt(i))) i++
  return i === 0 ? result : `${raw.slice(0, i)}${result}`
}

/** 加上原文结尾的空白；译文以全角标点结尾时不加 */
export function withTrailing(raw: string, result: string): string {
  if (hasFullPunctEnd(result)) return result
  let i = raw.length
  while (i > 0 && isSpaceCode(raw.charCodeAt(i - 1))) i--
  return i === raw.length ? result : `${result}${raw.slice(i)}`
}

/** 替换函数查表误中原型链上的键（constructor、toString、__proto__ 等）时，拼进译文的函数源码或对象字样 */
const PROTOTYPE_LEAK_RE = /\[native code\]|\[object Object\]/

function callReplacer(source: string, replace: () => string): string | undefined {
  try {
    const result = replace()
    return result.includes('[') && PROTOTYPE_LEAK_RE.test(result) && !PROTOTYPE_LEAK_RE.test(source)
      ? undefined
      : result
  } catch {
    return undefined
  }
}

const INLINE_PROBE_RE = /[\ue100-\ue2ff]|\{#?\}/g
const TAGGED_INLINE_RE_CACHE = new WeakMap<RegExp, RegExp | null>()

function tagSlotRegExp(re: RegExp): RegExp | undefined {
  const cached = TAGGED_INLINE_RE_CACHE.get(re)
  if (cached !== undefined) return cached ?? undefined
  const src = re.source
  let out = ''
  let inClass = false
  for (let i = 0; i < src.length;) {
    const ch = src[i]!
    if (ch === '\\') {
      if (inClass && src.startsWith('\\ue000-\\ue001', i)) {
        out += '\ue100-\ue2ff'
        i += 13
        continue
      }
      if (src.startsWith('\\ue000', i)) {
        out += inClass ? '\ue100-\ue1ff' : '[\ue100-\ue1ff]'
        i += 6
        continue
      }
      if (src.startsWith('\\ue001', i)) {
        out += inClass ? '\ue200-\ue2ff' : '[\ue200-\ue2ff]'
        i += 6
        continue
      }
      out += src.slice(i, i + 2)
      i += 2
      continue
    }
    if (ch === '[' && !inClass) inClass = true
    else if (ch === ']' && inClass) inClass = false
    else if (ch === '\ue000') {
      if (inClass && src.startsWith('\ue000-\ue001', i)) {
        out += '\ue100-\ue2ff'
        i += 3
      } else {
        out += inClass ? '\ue100-\ue1ff' : '[\ue100-\ue1ff]'
        i += 1
      }
      continue
    } else if (ch === '\ue001') {
      out += inClass ? '\ue200-\ue2ff' : '[\ue200-\ue2ff]'
      i += 1
      continue
    }
    out += ch
    i += 1
  }
  let compiled: RegExp | null
  try {
    compiled = new RegExp(out, re.flags)
  } catch {
    compiled = null
  }
  TAGGED_INLINE_RE_CACHE.set(re, compiled)
  return compiled ?? undefined
}

function preservesInlineSlotOrder(key: string, rule: RegExpRule): boolean {
  let slotCount = 0
  let taggedKey = ''
  for (let i = 0; i < key.length; i++) {
    const ch = key[i]!
    if (ch === SLOT || ch === NUM_SLOT) {
      if (slotCount >= 256) return false
      taggedKey += String.fromCharCode((ch === NUM_SLOT ? 0xe200 : 0xe100) + slotCount++)
    } else {
      taggedKey += ch
    }
  }
  if (slotCount === 0) return true
  const [re, repl] = rule
  const taggedRe = tagSlotRegExp(re)
  if (!taggedRe) return false
  const probe = applyRule(taggedKey, [taggedRe, repl])
  if (probe === undefined) return false
  const captured = new Set<number>()
  for (let i = 0; i < probe.length; i++) {
    const c = probe.charCodeAt(i)
    if (c >= 0xe100 && c <= 0xe2ff) {
      const idx = c & 0xff
      if (captured.has(idx)) return false
      captured.add(idx)
    }
  }
  const uncaptured: number[] = []
  for (let i = 0; i < slotCount; i++) {
    if (!captured.has(i)) uncaptured.push(i)
  }
  let u = 0
  let expected = 0
  INLINE_PROBE_RE.lastIndex = 0
  for (let m: RegExpExecArray | null; (m = INLINE_PROBE_RE.exec(probe)) !== null;) {
    const tok = m[0]
    if (tok[0] === '{') {
      if (u >= uncaptured.length || uncaptured[u++] !== expected++) return false
    } else if ((tok.charCodeAt(0) & 0xff) !== expected++) {
      return false
    }
  }
  return u === uncaptured.length && expected === slotCount
}

export function applyRule(text: string, rule: RegExpRule): string | undefined {
  const re = rule[0]
  const stateful = re.global || re.sticky
  if (stateful) re.lastIndex = 0
  try {
    const match = re.exec(text)
    if (!match) return undefined
    if (typeof rule[1] === 'string') {
      if (stateful) re.lastIndex = 0
      return text.replace(re, rule[1])
    }
    return callReplacer(text, () =>
      (rule[1] as RegExpReplacer)(match[0], ...match.slice(1).map((group) => group ?? '')),
    )
  } finally {
    if (stateful) re.lastIndex = 0
  }
}

function addInline(page: CompiledPage, [pattern, translation]: InlineRule): void {
  if (typeof pattern !== 'string') {
    page.inlineRules.push([patternRegExp(pattern), translation])
    return
  }
  const key = patternKey(pattern)
  const general = generalizeKey(key)
  const group = page.inlineStrings.get(general) ?? []
  if (group.some((entry) => entry.key === key)) return
  const entry: InlineEntry = { key, numeric: key.split(NUM_SLOT).length - 1, translation }
  const at = group.findIndex((other) => other.numeric < entry.numeric)
  page.inlineStrings.set(general, at < 0 ? [...group, entry] : [...group.slice(0, at), entry, ...group.slice(at)])
}

function exactInline(translation: string | RegExpReplacer, key: string): string | undefined {
  if (typeof translation === 'string') return translation
  return callReplacer(key, () => translation(key))
}

function emptyPage(): CompiledPage {
  return {
    scopedSources: [],
    regexp: [],
    ignore: [],
    attributeRules: [],
    inlineStrings: new Map(),
    inlineRules: [],
    mergeText: [],
  }
}

function sameScope(a: readonly PageKey[], b: readonly PageKey[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

export function createMatcher(bundle: LocaleBundle, options: MatcherOptions = {}): Matcher {
  const globalStaticSources: Table[] = []
  const labelNames = new Map<string, string>()
  const labelDescriptions = new Map<string, string>()
  const listNames = new Map<string, string>()
  const labelRegexp: RegExpRule[] = []
  const pages = new Map<PageKey, CompiledPage>()
  for (const [key, dict] of bundle) {
    const page = pages.get(key) ?? emptyPage()
    pages.set(key, page)
    if (dict.static) globalStaticSources.push(dict.static)
    addEntries(labelNames, dict.labels)
    addEntries(labelDescriptions, dict.labelDescriptions)
    addEntries(listNames, dict.listNames)
    labelRegexp.push(...(dict.labelRegexp ?? []))
    if (dict.scoped) page.scopedSources.push(dict.scoped)
    page.regexp.push(...(dict.regexp ?? []))
    page.ignore.push(...(dict.ignore ?? []))
    page.attributeRules.push(...(dict.attributeRules ?? []))
    for (const rule of dict.inline ?? []) addInline(page, rule)
    page.mergeText.push(...(dict.mergeText ?? []))
  }
  const custom = compileCustom(options.custom)
  const customNonLatin = new Map<string, string>()
  let maxCustomLen = 0
  for (const [key, value] of custom) {
    if (key.length > maxCustomLen) maxCustomLen = key.length
    if (!hasLatin(key)) customNonLatin.set(key, value)
  }
  const maxCacheSize = options.maxCacheSize ?? DEFAULT_MAX_CACHE_SIZE
  const scopes = new Map<string, CompiledScope>()
  let mruCompiled: CompiledScope | undefined
  let globalStaticMap: Map<string, string> | undefined
  let globalExact: ExactTable | null | undefined

  function resolveScope(scope: readonly PageKey[]): CompiledScope {
    if (mruCompiled !== undefined && sameScope(scope, mruCompiled.scope)) return mruCompiled
    const key = scope.join('|')
    let entry = scopes.get(key)
    if (!entry) {
      if (scopes.size >= 32) scopes.clear()
      entry = {
        scope: [...scope],
        textCache: maxCacheSize > 0 ? new Map() : null,
        inlineCache: maxCacheSize > 0 ? new Map() : null,
      }
      scopes.set(key, entry)
    }
    mruCompiled = entry
    return entry
  }

  function getGlobalStaticMap(): Map<string, string> {
    if (globalStaticMap !== undefined) return globalStaticMap
    if (globalStaticSources.length > 3 && GLOBAL_STATIC_MAP_CACHE.has(bundle)) {
      globalStaticMap = GLOBAL_STATIC_MAP_CACHE.get(bundle)!
      return globalStaticMap
    }
    const map = new Map<string, string>()
    for (let i = 0; i < globalStaticSources.length; i++) addEntries(map, globalStaticSources[i])
    globalStaticMap = map
    if (globalStaticSources.length > 3) GLOBAL_STATIC_MAP_CACHE.set(bundle, map)
    return map
  }

  function globalTable(): ExactTable | null {
    if (globalExact !== undefined) return globalExact
    if (globalStaticSources.length > 3 && GLOBAL_EXACT_CACHE.has(bundle)) {
      globalExact = GLOBAL_EXACT_CACHE.get(bundle)!
      return globalExact
    }
    globalExact = buildExactTable(getGlobalStaticMap())
    if (globalStaticSources.length > 3) GLOBAL_EXACT_CACHE.set(bundle, globalExact)
    return globalExact
  }

  function exactOf(compiled: CompiledScope): ExactTable | null {
    if (compiled.exact !== undefined) return compiled.exact
    let hasScoped = false
    for (let i = 0; i < compiled.scope.length; i++) {
      const page = pages.get(compiled.scope[i]!)
      if (page && page.scopedSources.length > 0) {
        hasScoped = true
        break
      }
    }
    if (custom.size === 0 && !hasScoped) {
      compiled.exact = globalTable()
      return compiled.exact
    }
    const map = new Map<string, string>(getGlobalStaticMap())
    for (let i = 0; i < compiled.scope.length; i++) {
      const page = pages.get(compiled.scope[i]!)
      if (!page || page.scopedSources.length === 0) continue
      for (const [k, v] of scopedOf(page)) map.set(k, v)
    }
    for (const [k, v] of custom) map.set(k, v)
    compiled.exact = buildExactTable(map)
    return compiled.exact
  }

  function regexpOf(compiled: CompiledScope): RegExpLookup | null {
    if (compiled.regexp !== undefined) return compiled.regexp
    const rules: RegExpRule[] = []
    for (let i = compiled.scope.length - 1; i >= 0; i--) {
      const page = pages.get(compiled.scope[i]!)
      if (page && page.regexp.length > 0) rules.push(...page.regexp)
    }
    const re = rules.length > 0 ? createRegExpLookup(rules) : null
    compiled.regexp = re
    compiled.missTailRe = re?.wildAnchorSource ? new RegExp(`(?:${re.wildAnchorSource}|[.!?]\\s+[A-Z])`) : null
    return re
  }

  function lookupInScope(text: string, compiled: CompiledScope): string | undefined {
    const exact = compiled.exact !== undefined ? compiled.exact : exactOf(compiled)
    const exactHit = lookupExact(exact, text)
    if (exactHit !== undefined) return exactHit
    const re = compiled.regexp !== undefined ? compiled.regexp : regexpOf(compiled)
    return re !== null ? re.match(text) : undefined
  }

  function splitAndTranslateSentences(text: string, compiled: CompiledScope): string | undefined {
    const sentences = text.split(SENTENCE_BREAK_RE, MAX_SENTENCES + 1)
    if (sentences.length < 2 || sentences.length > MAX_SENTENCES) return undefined
    let result = ''
    for (const sentence of sentences) {
      const translated =
        lookupInScope(sentence, compiled) ??
        (EXTRA_PERIOD_RE.test(sentence) ? lookupInScope(sentence.slice(0, -1), compiled) : undefined)
      if (translated === undefined) return undefined
      result += result && !hasFullPunctEnd(result) ? ` ${translated}` : translated
    }
    return result
  }

  function lookupSentences(text: string, compiled: CompiledScope): string | undefined {
    if (text.length < 4 || !HAS_SENTENCE_BREAK_RE.test(text)) return undefined
    return splitAndTranslateSentences(text, compiled)
  }

  function translateUncached(text: string, compiled: CompiledScope): string | undefined {
    const exact = compiled.exact !== undefined ? compiled.exact : exactOf(compiled)
    const exactHit = lookupExact(exact, text)
    if (exactHit !== undefined) return exactHit
    const re = compiled.regexp !== undefined ? compiled.regexp : regexpOf(compiled)
    if (re !== null) {
      if (re.matchFast !== undefined) {
        const r = re.matchFast(text)
        if (typeof r === 'string') return r
        if (r === undefined) {
          if (!compiled.missTailRe!.test(text)) return undefined
          const wildHit = re.matchWild!(text)
          if (wildHit !== undefined) return wildHit
          return text.length >= 4 && HAS_SENTENCE_BREAK_RE.test(text)
            ? splitAndTranslateSentences(text, compiled)
            : undefined
        }
        return lookupSentences(text, compiled)
      }
      const hit = re.match(text)
      if (hit !== undefined) return hit
    }
    return lookupSentences(text, compiled)
  }

  function translate(text: string, scope: readonly PageKey[]): string | undefined {
    const len = text.length
    if (len === 0 || (len > MAX_FAST_TRANSLATE_LEN && len > maxCustomLen)) return undefined
    const c0 = text.charCodeAt(0)
    if (
      ((c0 | 32) - 97) >>> 0 >= 26 &&
      ((text.charCodeAt(len - 1) | 32) - 97) >>> 0 >= 26 &&
      (len < 2 || ((text.charCodeAt(len - 2) | 32) - 97) >>> 0 >= 26) &&
      !hasLatin(text)
    ) {
      return customNonLatin.size > 0 ? customNonLatin.get(text) : undefined
    }
    const compiled = resolveScope(scope)
    const cache = compiled.textCache
    if (cache !== null && len <= MAX_CACHE_KEY_LEN) {
      const cached = cache.get(text)
      if (cached !== undefined) return cached ?? undefined
      const result = translateUncached(text, compiled)
      if (cache.size >= maxCacheSize) cache.clear()
      cache.set(text, result ?? null)
      return result
    }
    return translateUncached(text, compiled)
  }

  function translateRaw(raw: string, scope: readonly PageKey[]): string | undefined {
    const result = translate(normalizeText(raw), scope)
    return result === undefined ? undefined : withTrailing(raw, withLeading(raw, result))
  }

  function ignoreSelectors(scope: readonly PageKey[]): readonly string[] {
    return scope.flatMap((key) => pages.get(key)?.ignore ?? [])
  }

  function attributeRules(scope: readonly PageKey[]): readonly AttributeRule[] {
    return [...scope].reverse().flatMap((key) => pages.get(key)?.attributeRules ?? [])
  }

  function lookupInline(key: string, scope: readonly PageKey[]): string | undefined {
    const compiled = resolveScope(scope)
    if (compiled.inlinePages === undefined) {
      const segments: CompiledInlinePage[] = []
      for (let i = compiled.scope.length - 1; i >= 0; i--) {
        const page = pages.get(compiled.scope[i]!)
        if (!page || (page.inlineStrings.size === 0 && page.inlineRules.length === 0)) continue
        segments.push({
          strings: page.inlineStrings.size > 0 ? page.inlineStrings : null,
          lookup: page.inlineRules.length > 0 ? createRegExpLookup(page.inlineRules) : null,
          rules: page.inlineRules.length > 0 ? page.inlineRules : null,
          bijection: page.inlineRules.some(([, r]) => typeof r === 'function' || r.includes('$')),
        })
      }
      compiled.inlinePages = segments.length > 0 ? segments : null
    }
    const inlinePages = compiled.inlinePages
    if (!inlinePages) return undefined
    const general = generalizeKey(key)
    for (let p = 0; p < inlinePages.length; p++) {
      const seg = inlinePages[p]!
      const entries = seg.strings?.get(general)
      if (entries) {
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i]!
          const hit = keyMatches(entry.key, key) ? exactInline(entry.translation, key) : undefined
          if (hit !== undefined) return hit
        }
      }
      const hit = seg.lookup?.match(key)
      if (hit !== undefined) {
        if (!seg.bijection || !seg.rules) return hit
        for (let i = 0; i < seg.rules.length; i++) {
          const rule = seg.rules[i]!
          const res = applyRule(key, rule)
          if (res !== undefined && preservesInlineSlotOrder(key, rule)) return res
        }
      }
    }
    return undefined
  }

  function translateInline(key: string, scope: readonly PageKey[]): string | undefined {
    if (!key || !hasLatin(key)) return undefined
    const compiled = resolveScope(scope)
    const cache = compiled.inlineCache
    if (cache !== null && key.length <= MAX_CACHE_KEY_LEN) {
      const cached = cache.get(key)
      if (cached !== undefined) return cached ?? undefined
      const result = lookupInline(key, scope)
      if (cache.size >= maxCacheSize) cache.clear()
      cache.set(key, result ?? null)
      return result
    }
    return lookupInline(key, scope)
  }

  function hasInline(scope: readonly PageKey[]): boolean {
    return scope.some((key) => {
      const page = pages.get(key)
      return page !== undefined && (page.inlineStrings.size > 0 || page.inlineRules.length > 0)
    })
  }

  function mergeSelectors(scope: readonly PageKey[]): readonly string[] {
    return scope.flatMap((key) => pages.get(key)?.mergeText ?? [])
  }

  let labelRuleLookup: RegExpLookup | undefined
  let labelDescTable: ExactTable | null | undefined
  let labelNamesTable: ExactTable | null | undefined
  let listNamesTable: ExactTable | null | undefined
  const hasLabels = labelNames.size > 0 || labelDescriptions.size > 0 || labelRegexp.length > 0 || listNames.size > 0

  function lookupLabelDescription(text: string): string | undefined {
    const hit = lookupExact((labelDescTable ??= buildExactTable(labelDescriptions)), text)
    if (hit !== undefined || labelRegexp.length === 0) return hit
    labelRuleLookup ??= createRegExpLookup(labelRegexp)
    return labelRuleLookup.match(text)
  }

  function translateLabel(raw: string, part: LabelPart): string | undefined {
    if (!hasLabels) return undefined
    const text = normalizeText(raw)
    const label =
      part === 'name'
        ? lookupExact((labelNamesTable ??= buildExactTable(labelNames)), text)
        : part === 'list'
          ? lookupExact((listNamesTable ??= buildExactTable(listNames)), text)
          : lookupLabelDescription(text)
    return label === undefined ? undefined : withTrailing(raw, withLeading(raw, label))
  }

  return {
    translate,
    translateRaw,
    ignoreSelectors,
    attributeRules,
    translateInline,
    hasInline,
    mergeSelectors,
    translateLabel,
    hasLabels: () => hasLabels,
  }
}
