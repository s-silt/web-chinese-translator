/**
 * 正则规则索引：
 * - createRegExpLookup：匹配器热路径使用的 2D (首字符, 尾字符) 自动机分派 + 长度下限/前缀/后缀/锚点过滤 + 字符串替换预编译
 */
import type { RegExpRule } from './types'

export interface RegExpLookup {
  /** 在文本上按顺序执行正则规则并返回首条命中的译文 */
  match(text: string): string | undefined
  /** 仅当存在可延迟执行的双端通配规则时提供；由 matcher 与句末断点正则联合预检 */
  readonly wildAnchorSource?: string
  matchFast?(text: string): string | null | undefined
  matchWild?(text: string): string | undefined
}

/** 这些标志改变首尾字符的含义：m 让 ^/$ 匹配行边界，u / v 按码点处理，g / y 由 lastIndex 决定起点 */
const UNSUPPORTED_FLAGS_RE = /[muvgy]/
/** 前缀/后缀/字面锚点推导另外不支持 i（大小写不定） */
const PREFIX_UNSUPPORTED_FLAGS_RE = /[imuvgy]/
const META: ReadonlySet<string> = new Set(['\\', '^', '$', '.', '|', '?', '*', '+', '(', ')', '[', ']', '{', '}'])
const ALNUM_RE = /[A-Za-z0-9]/
const ASCII_LETTER_RE = /[A-Za-z]/
const ASCII_LIMIT = 0x80
const REPEAT_RE = /^\{(\d+)(?:,(\d*))?\}/
const UNICODE_ESCAPE_RE = /^[\da-f]{4}$/i
const HEX_ESCAPE_RE = /^[\da-f]{2}$/i
const MAX_CLASS_RANGE = 256
const DIGITS: readonly string[] = [...'0123456789']
const WORD_CHARS: readonly string[] = [
  ...'0123456789',
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  '_',
  ...'abcdefghijklmnopqrstuvwxyz',
]

/** 扫描 [start, end)：跳过转义与字符类，遇到括号与顶层 | 时回调 */
function scan(
  source: string,
  start: number,
  end: number,
  visit: (char: string, index: number) => boolean | void,
): void {
  let inClass = false
  for (let index = start; index < end; index += 1) {
    const char = source[index]!
    if (char === '\\') {
      index += 1
      continue
    }
    if (inClass) {
      if (char === ']') inClass = false
      continue
    }
    if (char === '[') inClass = true
    else if (visit(char, index) === true) return
  }
}

function alternatives(source: string, start: number, end: number): [number, number][] {
  const parts: [number, number][] = []
  let depth = 0
  let from = start
  scan(source, start, end, (char, index) => {
    if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    else if (char === '|' && depth === 0) {
      parts.push([from, index])
      from = index + 1
    }
  })
  parts.push([from, end])
  return parts
}

function closingParen(source: string, start: number): number {
  let depth = 0
  let found = -1
  scan(source, start, source.length, (char, index) => {
    if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) {
        found = index
        return true
      }
    }
    return false
  })
  return found
}

function optionalAt(source: string, index: number): boolean {
  const char = source[index]
  if (char === '?' || char === '*') return true
  if (char !== '{') return false
  const repeat = REPEAT_RE.exec(source.slice(index))
  return repeat !== null && Number(repeat[1]) === 0
}

function groupBodyStart(source: string, open: number, close: number): number {
  const inner = open + 1
  if (source[inner] !== '?') return inner
  if (source[inner + 1] === ':') return inner + 2
  if (source[inner + 1] === '<' && source[inner + 2] !== '=' && source[inner + 2] !== '!') {
    const nameEnd = source.indexOf('>', inner)
    return nameEnd < 0 || nameEnd > close ? -1 : nameEnd + 1
  }
  return -1
}

function escapedChar(source: string, index: number): [string, number] | undefined {
  const escaped = source[index]
  if (escaped === undefined) return undefined
  if (!ALNUM_RE.test(escaped)) return [escaped, 1]
  const hex = escaped === 'u' ? UNICODE_ESCAPE_RE.exec(source.slice(index + 1, index + 5)) : null
  if (hex) return [String.fromCharCode(Number.parseInt(hex[0], 16)), 5]
  const byte = escaped === 'x' ? HEX_ESCAPE_RE.exec(source.slice(index + 1, index + 3)) : null
  if (byte) return [String.fromCharCode(Number.parseInt(byte[0], 16)), 3]
  return undefined
}

function classHead(source: string, open: number, allowWord = false): [Set<string>, number] | undefined {
  if (source[open + 1] === '^') return undefined
  const chars = new Set<string>()
  let index = open + 1
  while (index < source.length) {
    let char = source[index]!
    if (char === ']') return chars.size > 0 ? [chars, index + 1] : undefined
    if (char === '\\') {
      const next = source[index + 1]
      if (next === 'd') {
        for (const digit of DIGITS) chars.add(digit)
        index += 2
        if (source[index] === '-' && source[index + 1] !== ']' && source[index + 1] !== undefined) {
          return undefined
        }
        continue
      }
      if (allowWord && next === 'w') {
        for (const w of WORD_CHARS) chars.add(w)
        index += 2
        if (source[index] === '-' && source[index + 1] !== ']' && source[index + 1] !== undefined) {
          return undefined
        }
        continue
      }
      const escaped = escapedChar(source, index + 1)
      if (!escaped) return undefined
      char = escaped[0]
      index += 1 + escaped[1]
    } else index += 1
    if (source[index] !== '-' || source[index + 1] === ']' || source[index + 1] === undefined) {
      chars.add(char)
      continue
    }
    let last = source[index + 1]!
    let width = 1
    if (last === '\\') {
      const escaped = escapedChar(source, index + 2)
      if (!escaped) return undefined
      last = escaped[0]
      width = 1 + escaped[1]
    }
    const from = char.charCodeAt(0)
    const to = last.charCodeAt(0)
    if (to < from || to - from > MAX_CLASS_RANGE) return undefined
    for (let code = from; code <= to; code += 1) chars.add(String.fromCharCode(code))
    index += 1 + width
  }
  return undefined
}

function sequenceHead(source: string, start: number, end: number, depth = 0): Set<string> | undefined {
  if (start >= end || depth > 64) return undefined
  const char = source[start]!
  let head: Set<string>
  let next: number
  if (char === '\\') {
    if (source[start + 1] === 'd') {
      head = new Set(DIGITS)
      next = start + 2
    } else {
      const escaped = escapedChar(source, start + 1)
      if (!escaped) return undefined
      head = new Set([escaped[0]])
      next = start + 1 + escaped[1]
    }
  } else if (char === '[') {
    const parsed = classHead(source, start)
    if (!parsed) return undefined
    ;[head, next] = parsed
  } else if (char === '(') {
    const close = closingParen(source, start)
    if (close < 0 || close >= end) return undefined
    const body = groupBodyStart(source, start, close)
    if (body < 0) return undefined
    head = new Set()
    for (const [from, to] of alternatives(source, body, close)) {
      const part = sequenceHead(source, from, to, depth + 1)
      if (!part) return undefined
      for (const item of part) head.add(item)
    }
    next = close + 1
  } else if (META.has(char)) {
    return undefined
  } else {
    head = new Set([char])
    next = start + 1
  }
  return next < end && optionalAt(source, next) ? undefined : head
}

export function hasTopLevelAlternative(pattern: RegExp): boolean {
  return alternatives(pattern.source, 0, pattern.source.length).length > 1
}

export function headSet(pattern: RegExp): ReadonlySet<string> | undefined {
  const { source, flags } = pattern
  if (UNSUPPORTED_FLAGS_RE.test(flags) || !source.startsWith('^') || hasTopLevelAlternative(pattern)) return undefined
  const head = sequenceHead(source, 1, source.length)
  if (!head || !flags.includes('i')) return head
  const folded = new Set<string>()
  for (const char of head) {
    if (char.charCodeAt(0) >= ASCII_LIMIT) return undefined
    if (ASCII_LETTER_RE.test(char)) {
      folded.add(char.toLowerCase())
      folded.add(char.toUpperCase())
    } else folded.add(char)
  }
  return folded
}

export function literalPrefix(pattern: RegExp): string {
  const { source, flags } = pattern
  if (PREFIX_UNSUPPORTED_FLAGS_RE.test(flags) || !source.startsWith('^') || hasTopLevelAlternative(pattern)) return ''
  let prefix = ''
  let index = 1
  while (index < source.length) {
    let char = source[index]!
    let width = 1
    if (char === '\\') {
      const escaped = source[index + 1]
      if (escaped === undefined || ALNUM_RE.test(escaped)) break
      char = escaped
      width = 2
    } else if (META.has(char)) break
    const after = source[index + width]
    if (after === '?' || after === '*' || after === '{') break
    prefix += char
    if (after === '+') break
    index += width
  }
  return prefix
}

function mergeOrdered(a: readonly number[], b: readonly number[]): number[] {
  const merged: number[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (j >= b.length || (i < a.length && a[i]! < b[j]!)) merged.push(a[i++]!)
    else merged.push(b[j++]!)
  }
  return merged
}

/** ─────────────────── 2D Automaton + Branch Specialization + Fast Extractors ─────────────────── */

interface SeqBounds {
  readonly nullable: boolean
  readonly head: Set<string> | undefined
  readonly second: Set<string> | undefined
  readonly penult: Set<string> | undefined
  readonly tail: Set<string> | undefined
  readonly len1Chars: Set<string> | undefined
  readonly head2: Set<number> | undefined
  readonly tail2: Set<number> | undefined
  readonly minLen: number
  readonly maxLen: number
  readonly prefix: string
  readonly guardPrefixes: readonly string[] | null
  readonly exactGuardPrefixes: boolean
  readonly suffix: string
  readonly optTailChar: string
  readonly optStem: string
  readonly anchor: string
  readonly hasAssertion: boolean
}

interface ParsedAtom {
  readonly isAssertion: boolean
  nullable: boolean
  readonly head: Set<string> | undefined
  second: Set<string> | undefined
  penult: Set<string> | undefined
  readonly tail: Set<string> | undefined
  len1Chars: Set<string> | undefined
  head2: Set<number> | undefined
  tail2: Set<number> | undefined
  minLen: number
  maxLen: number
  litChar?: string
  seqPrefix: string
  seqSuffix: string
  guardPrefixes: readonly string[] | null
  exactGuardPrefixes: boolean
  anchors: readonly string[]
}

const PROTOTYPE_LEAK_RE = /\[native code\]|\[object Object\]/
const EMPTY_CHARS = new Set<string>()
const EMPTY_PAIRS = new Set<number>()
const MAX_PAIR_PRODUCT = 256
const MAX_PAIR_UNION = 512
const DIGITS_SET = new Set<string>(DIGITS)
const WORD_CHARS_SET = new Set<string>(WORD_CHARS)
const SINGLE_CHAR_CACHE = new Map<string, Set<string>>()
const ANCHOR_MIN_LEN = 2
const MAX_BRANCHES = 32
const MAX_PATTERN_CACHE = 4096
const BACKREF_RE = /\\[1-9]/
const CAP_GROUP_START_RE = /\\.|\[[^\]\\]*(?:\\.[^\]\\]*)*\]|\((?:\?<(?![=!])|(?!\?))/g
const DIG_GROUP_SOURCE = '(\\d+)'
const KM_GROUP_SOURCE = '(\\d[\\d,]*(?:\\.\\d+)?[kKmM]?)'
const ASCII_LIT_PRE_RE = /^[A-Za-z0-9 #:/_-]*$/
const ASCII_LIT_SUF_RE = /^[A-Za-z0-9 #:/_-]+$/
const WORD_ALT_RE = /^[a-z]+\??(?:\|[a-z]+\??)*$/
const RELATIVE_WRAP_RULE_RE = /^\^(?:\[([A-Za-z])([A-Za-z])\]([a-z ]*)|([A-Za-z ]*))\((.+)\)\$$/
const KNOWN_MONTH_SOURCE =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)'
const KNOWN_DATE_SOURCE = `(?:${KNOWN_MONTH_SOURCE} \\d{1,2}(?:, \\d{4})?|${KNOWN_MONTH_SOURCE},? \\d{4}|\\d{1,2} ${KNOWN_MONTH_SOURCE},? \\d{4})`
const KNOWN_UNIT_SOURCE = '(?:second|minute|hour|day|week|month|year)'
const KNOWN_RELATIVE_SOURCE = `(?:(?:about |almost |over )?(?:\\d+|an?|one) ${KNOWN_UNIT_SOURCE}s? ago|in (?:\\d+|an?|one) ${KNOWN_UNIT_SOURCE}s?|just now|now|yesterday|today|tomorrow|(?:last|next|this) (?:week|month|year))`
const KNOWN_TIME_SOURCE = `(?:${KNOWN_RELATIVE_SOURCE}|(?:on )?${KNOWN_DATE_SOURCE})`
const PAST_TIME_UNITS: ReadonlySet<string> = new Set([
  'second',
  'seconds',
  'minute',
  'minutes',
  'hour',
  'hours',
  'day',
  'days',
  'week',
  'weeks',
  'month',
  'months',
  'year',
  'years',
])

function singletonCharSet(ch: string): Set<string> {
  let set = SINGLE_CHAR_CACHE.get(ch)
  if (!set) {
    set = new Set([ch])
    SINGLE_CHAR_CACHE.set(ch, set)
  }
  return set
}

function isAnchoredEnd(source: string): boolean {
  if (!source.endsWith('$')) return false
  let backslashes = 0
  for (let i = source.length - 2; i >= 0 && source[i] === '\\'; i--) backslashes++
  return (backslashes & 1) === 0
}

function classClose(source: string, open: number): number {
  for (let i = open + 1; i < source.length; i++) {
    if (source[i] === '\\') {
      i++
      continue
    }
    if (source[i] === ']') return i
  }
  return -1
}

function applyRepeatMax(maxLen: number, factor: number): number {
  if (factor === 0) return 0
  return maxLen === Infinity ? Infinity : maxLen * factor
}

function pickBestAnchor(candidates: readonly string[], prefix: string, suffix: string): string {
  let best = ''
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!
    if (!c || c === prefix || c === suffix) continue
    if (c.length < ANCHOR_MIN_LEN && !(c.length === 1 && c !== ' ' && !prefix && !suffix)) continue
    if (c.length > best.length || (c.length === best.length && best === '  ' && c !== '  ')) best = c
  }
  return best === '  ' ? '' : best
}

function pairAsciiSets(
  s1: ReadonlySet<string> | undefined,
  s2: ReadonlySet<string> | undefined,
): Set<number> | undefined {
  if (s1?.size === 0 || s2?.size === 0) return EMPTY_PAIRS
  if (!s1 || !s2) return undefined
  if (s1.size * s2.size > MAX_PAIR_PRODUCT) return undefined
  const out = new Set<number>()
  for (const a of s1) {
    const ca = a.charCodeAt(0)
    if (ca >= ASCII_LIMIT) return undefined
    for (const b of s2) {
      const cb = b.charCodeAt(0)
      if (cb >= ASCII_LIMIT) return undefined
      out.add((ca << 7) | cb)
    }
  }
  return out
}

function unionPairSets(a: Set<number> | undefined, b: Set<number> | undefined): Set<number> | undefined {
  if (!a || !b) return undefined
  if (a.size === 0) return b
  if (b.size === 0) return a
  if (a.size + b.size > MAX_PAIR_UNION) return undefined
  const out = new Set<number>(a)
  for (const v of b) out.add(v)
  return out
}

function unionCharSets(a: Set<string> | undefined, b: ReadonlySet<string> | undefined): Set<string> | undefined {
  if (!a || !b) return undefined
  if (b.size === 0) return a
  if (a.size === 0) return new Set(b)
  const out = new Set(a)
  for (const v of b) out.add(v)
  return out
}

function parseSeqFast(source: string, start: number, end: number, exactCase: boolean): SeqBounds | undefined {
  const atoms: ParsedAtom[] = []
  let hasAssertion = false
  let i = start
  while (i < end) {
    const ch = source[i]!
    let atom: ParsedAtom
    let next = i + 1
    let repeatHead: Set<string> | undefined

    if (ch === '\\') {
      const esc = source[i + 1]
      if (esc === undefined) return undefined
      if (esc === 'b' || esc === 'B') {
        hasAssertion = true
        atoms.push({
          isAssertion: true,
          nullable: true,
          head: EMPTY_CHARS,
          second: EMPTY_CHARS,
          penult: EMPTY_CHARS,
          tail: EMPTY_CHARS,
          len1Chars: EMPTY_CHARS,
          head2: EMPTY_PAIRS,
          tail2: EMPTY_PAIRS,
          minLen: 0,
          maxLen: 0,
          seqPrefix: '',
          seqSuffix: '',
          guardPrefixes: null,
          exactGuardPrefixes: false,
          anchors: [],
        })
        i += 2
        continue
      }
      if (esc >= '1' && esc <= '9') {
        const nextEsc = source[i + 2]
        if (nextEsc !== undefined && nextEsc >= '0' && nextEsc <= '9') return undefined
        atom = {
          isAssertion: false,
          nullable: true,
          head: undefined,
          second: undefined,
          penult: undefined,
          tail: undefined,
          len1Chars: undefined,
          head2: undefined,
          tail2: undefined,
          minLen: 0,
          maxLen: Infinity,
          seqPrefix: '',
          seqSuffix: '',
          guardPrefixes: null,
          exactGuardPrefixes: false,
          anchors: [],
        }
        next = i + 2
      } else if (esc === 'd') {
        repeatHead = DIGITS_SET
        atom = {
          isAssertion: false,
          nullable: false,
          head: DIGITS_SET,
          second: undefined,
          penult: undefined,
          tail: DIGITS_SET,
          len1Chars: DIGITS_SET,
          head2: undefined,
          tail2: undefined,
          minLen: 1,
          maxLen: 1,
          seqPrefix: '',
          seqSuffix: '',
          guardPrefixes: null,
          exactGuardPrefixes: false,
          anchors: [],
        }
        next = i + 2
      } else if (esc === 'w') {
        repeatHead = WORD_CHARS_SET
        atom = {
          isAssertion: false,
          nullable: false,
          head: WORD_CHARS_SET,
          second: undefined,
          penult: undefined,
          tail: WORD_CHARS_SET,
          len1Chars: WORD_CHARS_SET,
          head2: undefined,
          tail2: undefined,
          minLen: 1,
          maxLen: 1,
          seqPrefix: '',
          seqSuffix: '',
          guardPrefixes: null,
          exactGuardPrefixes: false,
          anchors: [],
        }
        next = i + 2
      } else if (esc === 's' || esc === 'D' || esc === 'W' || esc === 'S' || esc === '0') {
        if (esc === '0') return undefined
        atom = {
          isAssertion: false,
          nullable: false,
          head: undefined,
          second: undefined,
          penult: undefined,
          tail: undefined,
          len1Chars: undefined,
          head2: undefined,
          tail2: undefined,
          minLen: 1,
          maxLen: 1,
          seqPrefix: '',
          seqSuffix: '',
          guardPrefixes: null,
          exactGuardPrefixes: false,
          anchors: [],
        }
        next = i + 2
      } else {
        const parsed = escapedChar(source, i + 1)
        if (!parsed) return undefined
        const s = singletonCharSet(parsed[0])
        repeatHead = s
        atom = {
          isAssertion: false,
          nullable: false,
          head: s,
          second: undefined,
          penult: undefined,
          tail: s,
          len1Chars: s,
          head2: undefined,
          tail2: undefined,
          minLen: 1,
          maxLen: 1,
          litChar: exactCase ? parsed[0] : undefined,
          seqPrefix: '',
          seqSuffix: '',
          guardPrefixes: null,
          exactGuardPrefixes: false,
          anchors: [],
        }
        next = i + 1 + parsed[1]
      }
    } else if (ch === '[') {
      const close = classClose(source, i)
      if (close < 0 || close >= end) return undefined
      const parsed = classHead(source, i, true)
      if (parsed) {
        repeatHead = parsed[0]
        atom = {
          isAssertion: false,
          nullable: false,
          head: parsed[0],
          second: undefined,
          penult: undefined,
          tail: parsed[0],
          len1Chars: parsed[0],
          head2: undefined,
          tail2: undefined,
          minLen: 1,
          maxLen: 1,
          seqPrefix: '',
          seqSuffix: '',
          guardPrefixes: null,
          exactGuardPrefixes: false,
          anchors: [],
        }
      } else {
        atom = {
          isAssertion: false,
          nullable: false,
          head: undefined,
          second: undefined,
          penult: undefined,
          tail: undefined,
          len1Chars: undefined,
          head2: undefined,
          tail2: undefined,
          minLen: 1,
          maxLen: 1,
          seqPrefix: '',
          seqSuffix: '',
          guardPrefixes: null,
          exactGuardPrefixes: false,
          anchors: [],
        }
      }
      next = close + 1
    } else if (ch === '(') {
      const close = closingParen(source, i)
      if (close < 0 || close >= end) return undefined
      const inner = i + 1
      if (source[inner] === '?') {
        const c1 = source[inner + 1]
        const c2 = source[inner + 2]
        if (c1 === '=' || c1 === '!' || (c1 === '<' && (c2 === '=' || c2 === '!'))) {
          hasAssertion = true
          atoms.push({
            isAssertion: true,
            nullable: true,
            head: EMPTY_CHARS,
            second: EMPTY_CHARS,
            penult: EMPTY_CHARS,
            tail: EMPTY_CHARS,
            len1Chars: EMPTY_CHARS,
            head2: EMPTY_PAIRS,
            tail2: EMPTY_PAIRS,
            minLen: 0,
            maxLen: 0,
            seqPrefix: '',
            seqSuffix: '',
            guardPrefixes: null,
            exactGuardPrefixes: false,
            anchors: [],
          })
          i = close + 1
          continue
        }
      }
      const body = groupBodyStart(source, i, close)
      if (body < 0) return undefined
      const alts = alternatives(source, body, close)
      let gNullable = false
      let gHead: Set<string> | undefined = new Set()
      let gSecond: Set<string> | undefined = new Set()
      let gPenult: Set<string> | undefined = new Set()
      let gTail: Set<string> | undefined = new Set()
      let gLen1: Set<string> | undefined = new Set()
      let gHead2: Set<number> | undefined = exactCase ? new Set() : undefined
      let gTail2: Set<number> | undefined = exactCase ? new Set() : undefined
      let gMin = Infinity
      let gMax = 0
      let singleSub: SeqBounds | undefined
      let allPureLiteral = exactCase && alts.length > 1
      const pureLitPrefixes: string[] = []
      for (const [aFrom, aTo] of alts) {
        const sub = parseSeqFast(source, aFrom, aTo, exactCase)
        if (!sub) return undefined
        if (sub.hasAssertion) hasAssertion = true
        if (alts.length === 1) singleSub = sub
        if (sub.nullable) gNullable = true
        if (sub.minLen < gMin) gMin = sub.minLen
        if (sub.maxLen > gMax) gMax = sub.maxLen
        if (sub.maxLen > 0) {
          if (sub.head === undefined) gHead = undefined
          else if (gHead !== undefined) for (const c of sub.head) gHead.add(c)
          if (sub.tail === undefined) gTail = undefined
          else if (gTail !== undefined) for (const c of sub.tail) gTail.add(c)
          if (sub.minLen <= 1 && sub.maxLen >= 1) {
            if (sub.len1Chars === undefined) gLen1 = undefined
            else if (gLen1 !== undefined) for (const c of sub.len1Chars) gLen1.add(c)
          }
          if (sub.maxLen >= 2) {
            if (sub.second === undefined) gSecond = undefined
            else if (gSecond !== undefined) for (const c of sub.second) gSecond.add(c)
            if (sub.penult === undefined) gPenult = undefined
            else if (gPenult !== undefined) for (const c of sub.penult) gPenult.add(c)
            if (exactCase) {
              if (sub.head2 === undefined || (gHead2 !== undefined && gHead2.size + sub.head2.size > MAX_PAIR_UNION)) {
                gHead2 = undefined
              } else if (gHead2 !== undefined) {
                for (const p of sub.head2) gHead2.add(p)
              }
              if (sub.tail2 === undefined || (gTail2 !== undefined && gTail2.size + sub.tail2.size > MAX_PAIR_UNION)) {
                gTail2 = undefined
              } else if (gTail2 !== undefined) {
                for (const p of sub.tail2) gTail2.add(p)
              }
            }
          }
        }
        if (allPureLiteral) {
          if (
            sub.minLen > 0 &&
            sub.minLen === sub.maxLen &&
            sub.prefix.length === sub.minLen &&
            sub.guardPrefixes === null &&
            !sub.hasAssertion
          ) {
            pureLitPrefixes.push(sub.prefix)
          } else {
            allPureLiteral = false
          }
        }
      }
      if (gMax < 2) {
        gSecond = undefined
        gPenult = undefined
        gHead2 = undefined
        gTail2 = undefined
      }
      if (gMax === 0) {
        gHead = EMPTY_CHARS
        gTail = EMPTY_CHARS
        gLen1 = EMPTY_CHARS
      }
      atom = {
        isAssertion: false,
        nullable: gNullable,
        head: gHead,
        second: gSecond,
        penult: gPenult,
        tail: gTail,
        len1Chars: gLen1,
        head2: gHead2,
        tail2: gTail2,
        minLen: gMin === Infinity ? 0 : gMin,
        maxLen: gMax,
        seqPrefix: singleSub && !singleSub.nullable ? singleSub.prefix : '',
        seqSuffix: singleSub && !singleSub.nullable ? singleSub.suffix : '',
        guardPrefixes: allPureLiteral
          ? pureLitPrefixes
          : singleSub && !singleSub.nullable
            ? singleSub.guardPrefixes
            : null,
        exactGuardPrefixes:
          allPureLiteral ||
          (singleSub !== undefined && !singleSub.nullable && !singleSub.hasAssertion && singleSub.exactGuardPrefixes),
        anchors: singleSub?.anchor ? [singleSub.anchor] : [],
      }
      next = close + 1
    } else if (ch === '.') {
      atom = {
        isAssertion: false,
        nullable: false,
        head: undefined,
        second: undefined,
        penult: undefined,
        tail: undefined,
        len1Chars: undefined,
        head2: undefined,
        tail2: undefined,
        minLen: 1,
        maxLen: 1,
        seqPrefix: '',
        seqSuffix: '',
        guardPrefixes: null,
        exactGuardPrefixes: false,
        anchors: [],
      }
    } else if (
      ch === '^' ||
      ch === '$' ||
      ch === '?' ||
      ch === '*' ||
      ch === '+' ||
      ch === '{' ||
      ch === '}' ||
      ch === ')' ||
      ch === ']'
    ) {
      return undefined
    } else {
      const s = singletonCharSet(ch)
      repeatHead = s
      atom = {
        isAssertion: false,
        nullable: false,
        head: s,
        second: undefined,
        penult: undefined,
        tail: s,
        len1Chars: s,
        head2: undefined,
        tail2: undefined,
        minLen: 1,
        maxLen: 1,
        litChar: exactCase ? ch : undefined,
        seqPrefix: '',
        seqSuffix: '',
        guardPrefixes: null,
        exactGuardPrefixes: false,
        anchors: [],
      }
    }

    // Parse quantifier
    if (next < end) {
      const q = source[next]
      if (q === '?' || q === '*') {
        const origMin = atom.minLen
        const origMax = atom.maxLen
        atom.nullable = true
        atom.minLen = 0
        atom.litChar = undefined
        atom.seqPrefix = ''
        atom.seqSuffix = ''
        atom.guardPrefixes = null
        atom.exactGuardPrefixes = false
        atom.anchors = []
        if (q === '*') {
          atom.maxLen = Infinity
          if (origMin === 1 && origMax === 1) {
            atom.second = repeatHead
            atom.penult = repeatHead
          } else if (origMin < 2) {
            atom.second = undefined
            atom.penult = undefined
          }
          if (origMin < 2) {
            atom.head2 = undefined
            atom.tail2 = undefined
          }
        }
        next += 1
        if (next < end && source[next] === '?') next += 1
      } else if (q === '+') {
        const origMin = atom.minLen
        const origMax = atom.maxLen
        const origLit = atom.litChar
        const origPre = atom.seqPrefix
        const origSuf = atom.seqSuffix
        atom.maxLen = Infinity
        if (origMin === 1 && origMax === 1) {
          atom.second = repeatHead
          atom.penult = repeatHead
        } else if (origMin < 2) {
          atom.second = undefined
          atom.penult = undefined
        }
        if (origMin < 2) {
          atom.head2 = undefined
          atom.tail2 = undefined
        }
        atom.guardPrefixes = null
        atom.exactGuardPrefixes = false
        if (origLit !== undefined) {
          atom.seqPrefix = origLit
          atom.seqSuffix = origLit
          atom.anchors = origLit ? [origLit] : []
          atom.litChar = undefined
        } else {
          atom.seqPrefix = origPre
          atom.seqSuffix = origSuf
        }
        next += 1
        if (next < end && source[next] === '?') next += 1
      } else if (q === '{') {
        const m = REPEAT_RE.exec(source.slice(next, end))
        if (m) {
          const lo = Number(m[1])
          const hi = m[2] === undefined ? lo : m[2] === '' ? Infinity : Number(m[2])
          const origMin = atom.minLen
          const origMax = atom.maxLen
          if (lo === 0) {
            atom.nullable = true
            atom.minLen = 0
            atom.litChar = undefined
            atom.seqPrefix = ''
            atom.seqSuffix = ''
            atom.guardPrefixes = null
            atom.exactGuardPrefixes = false
            atom.anchors = []
          } else {
            atom.minLen *= lo
            if (hi !== lo || lo !== 1) {
              atom.litChar = undefined
              atom.seqPrefix = ''
              atom.seqSuffix = ''
              atom.guardPrefixes = null
              atom.exactGuardPrefixes = false
            }
            if (lo >= 2 && origMin >= 1) atom.len1Chars = EMPTY_CHARS
          }
          if (!(lo === 1 && hi === 1) && origMin < 2) {
            atom.head2 = undefined
            atom.tail2 = undefined
          }
          atom.maxLen = hi === Infinity ? Infinity : applyRepeatMax(atom.maxLen, hi)
          if (hi >= 2 && !(lo === 1 && hi === 1)) {
            if (origMin === 1 && origMax === 1) {
              atom.second = repeatHead
              atom.penult = repeatHead
            } else if (origMin < 2) {
              atom.second = undefined
              atom.penult = undefined
            }
          }
          next += m[0].length
          if (next < end && source[next] === '?') next += 1
        }
      }
    }

    atoms.push(atom)
    i = next
  }

  let seqNullable = true
  let minLen = 0
  let maxLen = 0
  let head: Set<string> | undefined = new Set()
  let stopHead = false
  for (let idx = 0; idx < atoms.length; idx++) {
    const a = atoms[idx]!
    minLen += a.minLen
    maxLen = maxLen === Infinity || a.maxLen === Infinity ? Infinity : maxLen + a.maxLen
    if (a.isAssertion || a.maxLen === 0 || stopHead) continue
    if (head !== undefined) {
      if (a.head === undefined) head = undefined
      else for (const c of a.head) head.add(c)
    }
    if (!a.nullable) {
      seqNullable = false
      stopHead = true
    }
  }
  if (maxLen === 0) head = EMPTY_CHARS

  let second: Set<string> | undefined = new Set()
  if (maxLen >= 2) {
    let at0 = true
    let at1 = false
    for (let idx = 0; idx < atoms.length; idx++) {
      const a = atoms[idx]!
      if (a.isAssertion || a.maxLen === 0) continue
      if (at0 && a.maxLen >= 2) {
        if (a.second === undefined) {
          second = undefined
          break
        }
        if (second !== undefined) for (const c of a.second) second.add(c)
      }
      if (at1) {
        if (a.head === undefined) {
          second = undefined
          break
        }
        if (second !== undefined) for (const c of a.head) second.add(c)
      }
      const nextAt0: boolean = at0 && a.nullable
      const nextAt1: boolean = (at1 && a.nullable) || (at0 && a.minLen <= 1 && a.maxLen >= 1)
      at0 = nextAt0
      at1 = nextAt1
      if (!at0 && !at1) break
    }
  } else {
    second = undefined
  }

  let tail: Set<string> | undefined = new Set()
  let lastNonAssertIdx = -1
  for (let idx = atoms.length - 1; idx >= 0; idx--) {
    const a = atoms[idx]!
    if (a.isAssertion || a.maxLen === 0) continue
    if (lastNonAssertIdx < 0) lastNonAssertIdx = idx
    if (tail !== undefined) {
      if (a.tail === undefined) tail = undefined
      else for (const c of a.tail) tail.add(c)
    }
    if (!a.nullable) break
  }
  if (maxLen === 0) tail = EMPTY_CHARS

  let penult: Set<string> | undefined = new Set()
  if (maxLen >= 2) {
    let atEnd0 = true
    let atEnd1 = false
    for (let idx = atoms.length - 1; idx >= 0; idx--) {
      const a = atoms[idx]!
      if (a.isAssertion || a.maxLen === 0) continue
      if (atEnd0 && a.maxLen >= 2) {
        if (a.penult === undefined) {
          penult = undefined
          break
        }
        if (penult !== undefined) for (const c of a.penult) penult.add(c)
      }
      if (atEnd1) {
        if (a.tail === undefined) {
          penult = undefined
          break
        }
        if (penult !== undefined) for (const c of a.tail) penult.add(c)
      }
      const nextEnd0: boolean = atEnd0 && a.nullable
      const nextEnd1: boolean = (atEnd1 && a.nullable) || (atEnd0 && a.minLen <= 1 && a.maxLen >= 1)
      atEnd0 = nextEnd0
      atEnd1 = nextEnd1
      if (!atEnd0 && !atEnd1) break
    }
  } else {
    penult = undefined
  }

  let prefix = ''
  let guardPrefixes: readonly string[] | null = null
  let exactGuardPrefixes = false
  if (exactCase) {
    let firstConsumingIdx = -1
    for (let idx = 0; idx < atoms.length; idx++) {
      const a = atoms[idx]!
      if (a.isAssertion) break
      if (a.nullable) break
      if (a.litChar !== undefined) {
        prefix += a.litChar
      } else if (a.seqPrefix !== '') {
        prefix += a.seqPrefix
        break
      } else if (a.guardPrefixes !== null && prefix === '' && firstConsumingIdx === -1) {
        if (a.exactGuardPrefixes) {
          let sufLit = ''
          let consumedAll = true
          for (let k = idx + 1; k < atoms.length; k++) {
            const ak = atoms[k]!
            if (ak.isAssertion || ak.nullable) {
              consumedAll = false
              break
            }
            if (ak.litChar !== undefined) {
              sufLit += ak.litChar
            } else {
              if (ak.seqPrefix !== '') sufLit += ak.seqPrefix
              consumedAll = false
              break
            }
          }
          guardPrefixes = sufLit ? a.guardPrefixes.map((p) => p + sufLit) : a.guardPrefixes
          exactGuardPrefixes = consumedAll
        } else {
          guardPrefixes = a.guardPrefixes
        }
        break
      } else {
        break
      }
      if (firstConsumingIdx === -1) firstConsumingIdx = idx
    }
  }

  let suffix = ''
  let optTailChar = ''
  let optStem = ''
  if (exactCase) {
    for (let idx = atoms.length - 1; idx >= 0; idx--) {
      const a = atoms[idx]!
      if (a.isAssertion) break
      if (a.nullable) break
      if (a.litChar !== undefined) suffix = a.litChar + suffix
      else if (a.seqSuffix !== '') {
        suffix = a.seqSuffix + suffix
        break
      } else break
    }
    if (suffix === '' && lastNonAssertIdx >= 1) {
      const aLast = atoms[lastNonAssertIdx]!
      if (aLast.nullable && aLast.maxLen === 1 && aLast.tail !== undefined && aLast.tail.size === 1) {
        const optChar = aLast.tail.values().next().value!
        let stem = ''
        for (let idx = lastNonAssertIdx - 1; idx >= 0; idx--) {
          const ak = atoms[idx]!
          if (ak.isAssertion || ak.nullable) break
          if (ak.litChar !== undefined) stem = ak.litChar + stem
          else if (ak.seqSuffix !== '') {
            stem = ak.seqSuffix + stem
            break
          } else break
        }
        if (stem.length >= 1 && stem[stem.length - 1] !== optChar) {
          optTailChar = optChar
          optStem = stem
        }
      }
    }
  }

  const anchorCandidates: string[] = []
  if (exactCase) {
    let run = ''
    for (const a of atoms) {
      if (a.isAssertion || a.nullable) {
        if (run) anchorCandidates.push(run)
        run = ''
        for (const anc of a.anchors) anchorCandidates.push(anc)
      } else if (a.litChar !== undefined) {
        run += a.litChar
      } else {
        if (a.seqPrefix) anchorCandidates.push(run + a.seqPrefix)
        else if (run) anchorCandidates.push(run)
        run = a.seqSuffix
        for (const anc of a.anchors) anchorCandidates.push(anc)
      }
    }
    if (run) anchorCandidates.push(run)
  }

  const anchor = pickBestAnchor(anchorCandidates, prefix, suffix)

  let len1Chars: Set<string> | undefined
  if (minLen > 1 || maxLen === 0) {
    len1Chars = EMPTY_CHARS
  } else if (head !== undefined && tail !== undefined) {
    const inter = new Set<string>()
    for (const c of head) if (tail.has(c)) inter.add(c)
    len1Chars = inter
  }

  let head2: Set<number> | undefined
  let tail2: Set<number> | undefined
  if (exactCase && maxLen >= 2) {
    const cAtoms: ParsedAtom[] = []
    for (let idx = 0; idx < atoms.length; idx++) {
      const a = atoms[idx]!
      if (!a.isAssertion && a.maxLen > 0) cAtoms.push(a)
    }
    if (prefix.length >= 2) {
      const c0 = prefix.charCodeAt(0)
      const c1 = prefix.charCodeAt(1)
      if (c0 < ASCII_LIMIT && c1 < ASCII_LIMIT) head2 = new Set([(c0 << 7) | c1])
    } else if (cAtoms.length > 0) {
      let curNull = true
      let curLen1: Set<string> | undefined = EMPTY_CHARS
      let curH2: Set<number> | undefined = EMPTY_PAIRS
      for (let idx = 0; idx < cAtoms.length; idx++) {
        const a = cAtoms[idx]!
        let nextH2 = unionPairSets(curH2, pairAsciiSets(curLen1, a.head))
        if (curNull && a.maxLen >= 2) nextH2 = unionPairSets(nextH2, a.head2)
        if (nextH2 === undefined) {
          curH2 = undefined
          break
        }
        curH2 = nextH2
        let nextLen1: Set<string> | undefined = a.nullable ? curLen1 : EMPTY_CHARS
        if (curNull && a.minLen <= 1) nextLen1 = unionCharSets(nextLen1, a.len1Chars)
        curLen1 = nextLen1
        curNull = curNull && a.nullable
        if (!curNull && curLen1 !== undefined && curLen1.size === 0) break
      }
      head2 = curH2
    }
    head2 ??= pairAsciiSets(head, second)

    if (suffix.length >= 2) {
      const cp = suffix.charCodeAt(suffix.length - 2)
      const cl = suffix.charCodeAt(suffix.length - 1)
      if (cp < ASCII_LIMIT && cl < ASCII_LIMIT) tail2 = new Set([(cp << 7) | cl])
    } else if (cAtoms.length > 0) {
      let sufNull = true
      let sufLen1: Set<string> | undefined = EMPTY_CHARS
      let sufT2: Set<number> | undefined = EMPTY_PAIRS
      for (let idx = cAtoms.length - 1; idx >= 0; idx--) {
        const a = cAtoms[idx]!
        let nextT2 = unionPairSets(sufT2, pairAsciiSets(a.tail, sufLen1))
        if (sufNull && a.maxLen >= 2) nextT2 = unionPairSets(nextT2, a.tail2)
        if (nextT2 === undefined) {
          sufT2 = undefined
          break
        }
        sufT2 = nextT2
        let nextLen1: Set<string> | undefined = a.nullable ? sufLen1 : EMPTY_CHARS
        if (sufNull && a.minLen <= 1) nextLen1 = unionCharSets(nextLen1, a.len1Chars)
        sufLen1 = nextLen1
        sufNull = sufNull && a.nullable
        if (!sufNull && sufLen1 !== undefined && sufLen1.size === 0) break
      }
      tail2 = sufT2
    }
    tail2 ??= pairAsciiSets(penult, tail)
  }

  return {
    nullable: seqNullable,
    head,
    second,
    penult,
    tail,
    len1Chars,
    head2,
    tail2,
    minLen,
    maxLen,
    prefix,
    guardPrefixes,
    exactGuardPrefixes,
    suffix,
    optTailChar,
    optStem,
    anchor,
    hasAssertion,
  }
}

function foldAsciiSet(set: Set<string> | undefined, fold: boolean): Set<string> | undefined {
  if (!set || !fold) return set
  const out = new Set<string>()
  for (const ch of set) {
    if (ch.charCodeAt(0) >= ASCII_LIMIT) return undefined
    if (ASCII_LETTER_RE.test(ch)) {
      out.add(ch.toLowerCase())
      out.add(ch.toUpperCase())
    } else out.add(ch)
  }
  return out
}

function unwrapOuterGroup(expr: string): string {
  while (expr.startsWith('(')) {
    const close = closingParen(expr, 0)
    if (close !== expr.length - 1) break
    const body = groupBodyStart(expr, 0, close)
    if (body < 0) break
    expr = expr.slice(body, close)
  }
  return expr
}

function findFirstMultiAltGroup(expr: string): { pre: string; post: string; alts: string[] } | undefined {
  let inClass = false
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i]!
    if (ch === '\\') {
      i++
      continue
    }
    if (inClass) {
      if (ch === ']') inClass = false
      continue
    }
    if (ch === '[') {
      inClass = true
      continue
    }
    if (ch !== '(') continue
    const close = closingParen(expr, i)
    if (close < 0) return undefined
    const qAfter = expr[close + 1]
    const quantified = qAfter === '?' || qAfter === '*' || qAfter === '+' || qAfter === '{'
    const body = groupBodyStart(expr, i, close)
    if (!quantified && body >= 0) {
      const alts = alternatives(expr, body, close)
      if (alts.length >= 2 && alts.length <= 8) {
        return {
          pre: expr.slice(0, i),
          post: expr.slice(close + 1),
          alts: alts.map(([a, b]) => expr.slice(a, b)),
        }
      }
    }
    i = close
  }
  return undefined
}

function expandBranches(body: string, exactCase: boolean, hasBackref: boolean): SeqBounds[] | undefined {
  if (hasBackref) {
    const single = parseSeqFast(body, 0, body.length, exactCase)
    return single ? [single] : undefined
  }
  const work: string[] = [unwrapOuterGroup(body)]
  const expanded: string[] = []
  while (work.length > 0) {
    const cur = unwrapOuterGroup(work.shift()!)
    const topAlts = alternatives(cur, 0, cur.length)
    if (topAlts.length > 1) {
      if (expanded.length + work.length + topAlts.length > MAX_BRANCHES) {
        expanded.push(cur)
        continue
      }
      for (const [a, b] of topAlts) work.push(cur.slice(a, b))
      continue
    }
    const split = findFirstMultiAltGroup(cur)
    if (split && expanded.length + work.length + split.alts.length <= MAX_BRANCHES) {
      for (const alt of split.alts) work.push(`${split.pre}(?:${alt})${split.post}`)
      continue
    }
    if (cur.startsWith('(?:') && expanded.length + work.length + 2 <= MAX_BRANCHES) {
      const cClose = closingParen(cur, 0)
      if (cClose > 3 && cClose < cur.length - 2 && cur[cClose + 1] === '?') {
        const restOff = cClose + (cur[cClose + 2] === '?' ? 3 : 2)
        work.push(cur.slice(restOff))
        work.push(`(?:${cur.slice(3, cClose)})${cur.slice(restOff)}`)
        continue
      }
    }
    if (cur.endsWith(')?') && expanded.length + work.length + 2 <= MAX_BRANCHES) {
      let openOpt = -1
      for (let k = cur.length - 3; k >= 0; k--) {
        if (
          cur[k] === '(' &&
          (k === 0 || cur[k - 1] !== '\\') &&
          closingParen(cur, k) === cur.length - 2 &&
          cur.slice(k, k + 3) === '(?:'
        ) {
          openOpt = k
          break
        }
      }
      if (openOpt > 0) {
        work.push(cur.slice(0, openOpt))
        work.push(`${cur.slice(0, openOpt)}(?:${cur.slice(openOpt + 3, -2)})`)
        continue
      }
    }
    expanded.push(cur)
  }
  const out: SeqBounds[] = []
  for (let i = 0; i < expanded.length; i++) {
    const b = parseSeqFast(expanded[i]!, 0, expanded[i]!.length, exactCase)
    if (!b) {
      const single = parseSeqFast(body, 0, body.length, exactCase)
      return single ? [single] : undefined
    }
    out.push(b)
  }
  return out
}

type FastStep = string | number
type CompiledExec = (text: string, match: RegExpExecArray) => string | undefined
type Exec1 = (text: string, g1: string) => string | undefined
type Exec2 = (text: string, g1: string, g2: string) => string | undefined
type FastMatcherFn = (text: string) => string | undefined

function countCapturingGroups(source: string): number {
  CAP_GROUP_START_RE.lastIndex = 0
  let count = 0
  let m: RegExpExecArray | null
  while ((m = CAP_GROUP_START_RE.exec(source)) !== null) {
    if (m[0].startsWith('(')) count++
  }
  return count
}

function guardResult(source: string, result: string): string | undefined {
  return result.includes('[') && PROTOTYPE_LEAK_RE.test(result) && !PROTOTYPE_LEAK_RE.test(source) ? undefined : result
}

function callFnMatch(
  replacement: (...args: string[]) => string,
  text: string,
  match: RegExpExecArray,
  callReplacer?: (source: string, fn: () => string) => string | undefined,
): string | undefined {
  const n = match.length
  if (!callReplacer) {
    try {
      const result =
        n === 1
          ? replacement(match[0]!)
          : n === 2
            ? replacement(match[0]!, match[1] ?? '')
            : n === 3
              ? replacement(match[0]!, match[1] ?? '', match[2] ?? '')
              : n === 4
                ? replacement(match[0]!, match[1] ?? '', match[2] ?? '', match[3] ?? '')
                : replacement(match[0]!, ...match.slice(1).map((g) => g ?? ''))
      return guardResult(text, result)
    } catch {
      return undefined
    }
  }
  if (n === 1) return callReplacer(text, () => replacement(match[0]!))
  if (n === 2) return callReplacer(text, () => replacement(match[0]!, match[1] ?? ''))
  if (n === 3) return callReplacer(text, () => replacement(match[0]!, match[1] ?? '', match[2] ?? ''))
  if (n === 4) return callReplacer(text, () => replacement(match[0]!, match[1] ?? '', match[2] ?? '', match[3] ?? ''))
  return callReplacer(text, () => replacement(match[0]!, ...match.slice(1).map((g) => g ?? '')))
}

function buildTemplateSteps(pattern: RegExp, replacement: string): readonly FastStep[] | null {
  const maxGroup = countCapturingGroups(pattern.source)
  const steps: FastStep[] = []
  let lit = ''
  let i = 0
  while (i < replacement.length) {
    const dollar = replacement.indexOf('$', i)
    if (dollar < 0) {
      lit += replacement.slice(i)
      break
    }
    lit += replacement.slice(i, dollar)
    const next = replacement[dollar + 1]
    if (next === '$') {
      lit += '$'
      i = dollar + 2
    } else if (next === '&') {
      if (lit) {
        steps.push(lit)
        lit = ''
      }
      steps.push(0)
      i = dollar + 2
    } else if (next !== undefined && next >= '1' && next <= '9') {
      const after = replacement[dollar + 2]
      if (after !== undefined && after >= '0' && after <= '9') return null
      const idx = Number(next)
      if (idx > maxGroup) return null
      if (lit) {
        steps.push(lit)
        lit = ''
      }
      steps.push(idx)
      i = dollar + 2
    } else if (
      next === '0' &&
      replacement[dollar + 2] !== undefined &&
      replacement[dollar + 2]! >= '1' &&
      replacement[dollar + 2]! <= '9'
    ) {
      return null
    } else if (next === '`' || next === "'" || next === '<') {
      return null
    } else {
      lit += '$'
      i = dollar + 1
    }
  }
  if (lit) steps.push(lit)
  return steps
}

function splicePartialMatch(text: string, match: RegExpExecArray, out: string): string {
  return match[0]!.length === text.length
    ? out
    : `${text.slice(0, match.index)}${out}${text.slice(match.index + match[0]!.length)}`
}

function compileRuleReplacement(
  rule: RegExpRule,
  callReplacer?: (source: string, fn: () => string) => string | undefined,
): CompiledExec {
  const [pattern, replacement] = rule
  if (typeof replacement === 'function') {
    return (text, match) => callFnMatch(replacement, text, match, callReplacer)
  }
  if (pattern.global) {
    return (text) => {
      pattern.lastIndex = 0
      return text.replace(pattern, replacement)
    }
  }
  if (!replacement.includes('$')) return (text, match) => splicePartialMatch(text, match, replacement)
  const steps = buildTemplateSteps(pattern, replacement)
  if (!steps) {
    return (text) => {
      pattern.lastIndex = 0
      return text.replace(pattern, replacement)
    }
  }
  return (text, match) => {
    let out = ''
    for (let k = 0; k < steps.length; k++) {
      const s = steps[k]!
      if (typeof s === 'string') out += s
      else out += match[s] ?? (s < match.length ? '' : `$${s}`)
    }
    return splicePartialMatch(text, match, out)
  }
}

function compileExec1(
  rule: RegExpRule,
  callReplacer?: (source: string, fn: () => string) => string | undefined,
): Exec1 | null {
  const [pattern, replacement] = rule
  if (typeof replacement === 'function') {
    if (!callReplacer) {
      return (text, g1) => {
        try {
          return guardResult(text, replacement(text, g1))
        } catch {
          return undefined
        }
      }
    }
    return (text, g1) => callReplacer(text, () => replacement(text, g1))
  }
  if (!replacement.includes('$')) return () => replacement
  const steps = buildTemplateSteps(pattern, replacement)
  if (!steps) return null
  if (steps.length === 2 && steps[0] === 1 && typeof steps[1] === 'string') {
    const suf = steps[1]
    return (_text, g1) => g1 + suf
  }
  if (steps.length === 2 && typeof steps[0] === 'string' && steps[1] === 1) {
    const pre = steps[0]
    return (_text, g1) => pre + g1
  }
  if (steps.length === 3 && typeof steps[0] === 'string' && steps[1] === 1 && typeof steps[2] === 'string') {
    const pre = steps[0]
    const suf = steps[2]
    return (_text, g1) => pre + g1 + suf
  }
  return (text, g1) => {
    let out = ''
    for (let k = 0; k < steps.length; k++) {
      const s = steps[k]!
      if (typeof s === 'string') out += s
      else if (s === 0) out += text
      else if (s === 1) out += g1
      else out += `$${s}`
    }
    return out
  }
}

function compileExec2(
  rule: RegExpRule,
  callReplacer?: (source: string, fn: () => string) => string | undefined,
): Exec2 | null {
  const [pattern, replacement] = rule
  if (typeof replacement === 'function') {
    if (!callReplacer) {
      return (text, g1, g2) => {
        try {
          return guardResult(text, replacement(text, g1, g2))
        } catch {
          return undefined
        }
      }
    }
    return (text, g1, g2) => callReplacer(text, () => replacement(text, g1, g2))
  }
  if (!replacement.includes('$')) return () => replacement
  const steps = buildTemplateSteps(pattern, replacement)
  if (!steps) return null
  return (text, g1, g2) => {
    let out = ''
    for (let k = 0; k < steps.length; k++) {
      const s = steps[k]!
      if (typeof s === 'string') out += s
      else if (s === 0) out += text
      else if (s === 1) out += g1
      else if (s === 2) out += g2
      else out += `$${s}`
    }
    return out
  }
}

function isPureDigitsSlice(s: string, from: number, to: number): boolean {
  if (from >= to) return false
  for (let i = from; i < to; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x30 || c > 0x39) return false
  }
  return true
}

/** Strict O(N) check matching ^\d[\d,]*(?:\.\d+)?[kKmM]?$ on slice [from, to) */
function isNumKmSlice(s: string, from: number, to: number): boolean {
  if (from >= to) return false
  const c0 = s.charCodeAt(from)
  if (c0 < 0x30 || c0 > 0x39) return false
  let i = from + 1
  while (i < to) {
    const c = s.charCodeAt(i)
    if ((c >= 0x30 && c <= 0x39) || c === 0x2c) i++
    else break
  }
  if (i < to && s.charCodeAt(i) === 0x2e) {
    i++
    if (i >= to) return false
    const d0 = s.charCodeAt(i)
    if (d0 < 0x30 || d0 > 0x39) return false
    i++
    while (i < to) {
      const c = s.charCodeAt(i)
      if (c >= 0x30 && c <= 0x39) i++
      else break
    }
  }
  if (i === to - 1) {
    const c = s.charCodeAt(i)
    if (c === 0x4b || c === 0x6b || c === 0x4d || c === 0x6d) return true
  }
  return i === to
}

function isPastRelativeAgoAt(text: string, pLen: number): boolean {
  const len = text.length
  if (len - pLen < 9 || !text.endsWith(' ago')) return false
  const c0 = text.charCodeAt(pLen)
  if (c0 < 0x30 || c0 > 0x39) return false
  let sp = pLen + 1
  while (sp < len) {
    const c = text.charCodeAt(sp)
    if (c === 0x20) break
    if (c < 0x30 || c > 0x39) return false
    sp++
  }
  if (sp >= len - 4) return false
  return PAST_TIME_UNITS.has(text.slice(sp + 1, len - 4))
}

function matchNumericRule(source: string, pat: string): { prefix: string; baseSuf: string; sufPlural: string } | null {
  if (!source.startsWith('^') || !source.endsWith('$')) return null
  const inner = source.slice(1, -1)
  const at = inner.indexOf(pat)
  if (at < 0) return null
  const prefix = inner.slice(0, at)
  const rawSuf = inner.slice(at + pat.length)
  if (!ASCII_LIT_PRE_RE.test(prefix)) return null
  let baseSuf = rawSuf
  let sufPlural = ''
  if (rawSuf.endsWith('?') && rawSuf.length >= 2) {
    if (rawSuf.at(-2) === '.') return null
    baseSuf = rawSuf.slice(0, -2)
    sufPlural = rawSuf.slice(0, -1)
  }
  if (!ASCII_LIT_SUF_RE.test(baseSuf) || (sufPlural !== '' && !ASCII_LIT_SUF_RE.test(sufPlural))) return null
  return { prefix, baseSuf, sufPlural }
}

interface NumSpec {
  readonly pattern: RegExp
  readonly pureDigits: boolean
  readonly pLen: number
  readonly prefix: string
  readonly baseSuf: string
  readonly sLen1: number
  readonly sufPlural: string
  readonly sLen2: number
  readonly safeBoundary: boolean
  readonly outPre: string | null
  readonly outSuf: string | null
  readonly cacheable: boolean
  smallTbl?: (string | undefined)[] | null
  readonly exec1: Exec1
}

interface RelAgoSpec {
  readonly p0: string
  readonly p1: string
  readonly pLen: number
  readonly two: boolean
  readonly exactTimeSource: boolean
  readonly cacheable: boolean
  uTable?: string[] | null
  uPre?: string[] | null
  uSuf?: string[] | null
  readonly exec1: Exec1
}

interface Word2Spec {
  readonly wordMask: number
  readonly wordSet: ReadonlySet<string>
  readonly outPre: string | null
  readonly outMid: string | null
  readonly outSuf: string | null
  readonly exec2: Exec2
}

interface CompiledBranch {
  readonly prefix: string
  readonly guardPrefixes: readonly string[] | null
  readonly suffix: string
  readonly optTailChar: string
  readonly optStem: string
  readonly anchor: string
  readonly minLen: number
  readonly maxLen: number
  readonly headMask: Uint32Array | null
  readonly headNonAscii: ReadonlySet<string> | null
  readonly c1Mask: Uint32Array | null
  readonly penultMask: Uint32Array | null
  readonly tailMask: Uint32Array | null
  readonly tailNonAscii: ReadonlySet<string> | null
  readonly head2: ReadonlySet<number> | null
  readonly tail2: ReadonlySet<number> | null
}

interface PatternAnalysis {
  readonly branches: readonly CompiledBranch[]
  readonly anyWildHead: boolean
  readonly headCodes: readonly number[] | null
  readonly headNonAscii: ReadonlySet<string> | null
  readonly hasEmpty: boolean
}

interface FastCompiledRule {
  readonly fallbackFn: FastMatcherFn
  readonly numSpec: NumSpec | null
  readonly relSpec: RelAgoSpec | null
  readonly word2Spec: Word2Spec | null
  readonly branches: readonly CompiledBranch[]
}

/** kind: 0 = fallback, 1 = NumSpec, 2 = RelAgoSpec, 3 = Word2Spec */
interface QuadEntry {
  readonly pos: number
  readonly kind: 0 | 1 | 2 | 3
  readonly fallbackFn: FastMatcherFn
  readonly numSpec: NumSpec | null
  readonly relSpec: RelAgoSpec | null
  readonly word2Spec: Word2Spec | null
  readonly prefix: string
  readonly p1: number
  readonly p2: number
  readonly guardPrefixes: readonly string[] | null
  readonly suffix: string
  readonly s2: number
  readonly s3: number
  readonly anchor: string
  readonly anchorComma: boolean
  readonly minLen: number
  readonly maxLen: number
  readonly c1Mask: Uint32Array | null
  readonly penultMask: Uint32Array | null
}

function extractSimpleTemplate1(
  pattern: RegExp,
  replacement: string | ((...a: string[]) => string),
): { outPre: string | null; outSuf: string | null } {
  if (typeof replacement !== 'string') return { outPre: null, outSuf: null }
  if (!replacement.includes('$')) return { outPre: replacement, outSuf: null }
  const steps = buildTemplateSteps(pattern, replacement)
  if (!steps) return { outPre: null, outSuf: null }
  if (steps.length === 2 && steps[0] === 1 && typeof steps[1] === 'string') return { outPre: '', outSuf: steps[1] }
  if (steps.length === 2 && typeof steps[0] === 'string' && steps[1] === 1) return { outPre: steps[0], outSuf: '' }
  if (steps.length === 3 && typeof steps[0] === 'string' && steps[1] === 1 && typeof steps[2] === 'string') {
    return { outPre: steps[0], outSuf: steps[2] }
  }
  return { outPre: null, outSuf: null }
}

function extractSimpleTemplate2(
  pattern: RegExp,
  replacement: string | ((...a: string[]) => string),
): { outPre: string | null; outMid: string | null; outSuf: string | null } {
  if (typeof replacement !== 'string' || !replacement.includes('$')) return { outPre: null, outMid: null, outSuf: null }
  const steps = buildTemplateSteps(pattern, replacement)
  if (!steps) return { outPre: null, outMid: null, outSuf: null }
  if (steps.length === 3 && steps[0] === 1 && typeof steps[1] === 'string' && steps[2] === 2) {
    return { outPre: '', outMid: steps[1], outSuf: '' }
  }
  if (
    steps.length === 4 &&
    typeof steps[0] === 'string' &&
    steps[1] === 1 &&
    typeof steps[2] === 'string' &&
    steps[3] === 2
  ) {
    return { outPre: steps[0], outMid: steps[2], outSuf: '' }
  }
  if (
    steps.length === 4 &&
    steps[0] === 1 &&
    typeof steps[1] === 'string' &&
    steps[2] === 2 &&
    typeof steps[3] === 'string'
  ) {
    return { outPre: '', outMid: steps[1], outSuf: steps[3] }
  }
  if (
    steps.length === 5 &&
    typeof steps[0] === 'string' &&
    steps[1] === 1 &&
    typeof steps[2] === 'string' &&
    steps[3] === 2 &&
    typeof steps[4] === 'string'
  ) {
    return { outPre: steps[0], outMid: steps[2], outSuf: steps[4] }
  }
  return { outPre: null, outMid: null, outSuf: null }
}

const REL_UNITS = ['second', 'minute', 'hour', 'day', 'week', 'month', 'year'] as const

function compileRuleFast(
  rule: RegExpRule,
  execReplace: CompiledExec,
  callReplacer?: (source: string, fn: () => string) => string | undefined,
): {
  readonly fallbackFn: FastMatcherFn
  readonly numSpec: NumSpec | null
  readonly relSpec: RelAgoSpec | null
  readonly word2Spec: Word2Spec | null
} {
  const [pattern, replacement] = rule
  const { source, flags } = pattern
  const resetIndex = flags.includes('g') || flags.includes('y')
  const fallbackFn: FastMatcherFn = (text) => {
    if (resetIndex) pattern.lastIndex = 0
    const match = pattern.exec(text)
    if (resetIndex) pattern.lastIndex = 0
    return match ? execReplace(text, match) : undefined
  }
  if (flags === '' && source.startsWith('^') && source.endsWith('$')) {
    const caps = countCapturingGroups(source)
    if (caps === 1) {
      const exec1 = compileExec1(rule, callReplacer)
      if (exec1 !== null) {
        // 1) Numeric 1-group extractor: (\d+) or (\d[\d,]*(?:\.\d+)?[kKmM]?)
        const digMatch = matchNumericRule(source, DIG_GROUP_SOURCE)
        const kmMatch = digMatch ? null : matchNumericRule(source, KM_GROUP_SOURCE)
        const nm = digMatch ?? kmMatch
        if (nm) {
          const { prefix, baseSuf, sufPlural } = nm
          const sample = digMatch ? '123' : '1,234.5k'
          const ok1 = pattern.exec(`${prefix}2${baseSuf}`)?.[1] === '2'
          const okSample = pattern.exec(`${prefix}${sample}${baseSuf}`)?.[1] === sample
          const ok2 = !sufPlural || pattern.exec(`${prefix}2${sufPlural}`)?.[1] === '2'
          const okNeg = pattern.exec(`${prefix}2 x${baseSuf}`) === null
          if (ok1 && okSample && ok2 && okNeg) {
            const c0 = baseSuf[0] ?? ''
            const safeBoundary =
              baseSuf.length > 0 &&
              !(c0 >= '0' && c0 <= '9') &&
              c0 !== '.' &&
              c0 !== ',' &&
              (digMatch !== null || !'kKmM'.includes(c0))
            const { outPre, outSuf } = extractSimpleTemplate1(pattern, replacement)
            return {
              fallbackFn,
              numSpec: {
                pattern,
                pureDigits: digMatch !== null,
                pLen: prefix.length,
                prefix,
                baseSuf,
                sLen1: baseSuf.length,
                sufPlural,
                sLen2: sufPlural.length,
                safeBoundary,
                outPre,
                outSuf,
                cacheable: typeof replacement === 'string',
                smallTbl: undefined,
                exec1,
              },
              relSpec: null,
              word2Spec: null,
            }
          }
        }

        // 2) Relative-time 1-group extractor: ^(?:\[Aa\]rest|Prefix)(...TIME_SOURCE...)$
        if (source.includes('second|minute|hour|day|week|month|year')) {
          const rm = RELATIVE_WRAP_RULE_RE.exec(source)
          if (rm) {
            const prefixes = rm[1] ? [`${rm[1]}${rm[3] ?? ''}`, `${rm[2]}${rm[3] ?? ''}`] : [rm[4] ?? '']
            const verified = prefixes.every(
              (p) =>
                pattern.exec(`${p}2 minutes ago`)?.[1] === '2 minutes ago' &&
                pattern.exec(`${p}1 second ago`)?.[1] === '1 second ago' &&
                pattern.exec(`${p}0123456789 days ago`)?.[1] === '0123456789 days ago' &&
                pattern.exec(`${p}2 bogus ago`) === null,
            )
            if (verified) {
              const p0 = prefixes[0]!
              const p1 = prefixes[1] ?? p0
              const exactTimeSource = rm[5] === KNOWN_TIME_SOURCE || rm[5] === KNOWN_RELATIVE_SOURCE
              return {
                fallbackFn,
                numSpec: null,
                relSpec: {
                  p0,
                  p1,
                  pLen: p0.length,
                  two: prefixes.length === 2,
                  exactTimeSource,
                  cacheable: typeof replacement === 'string' && prefixes.length <= 2,
                  uTable: undefined,
                  uPre: undefined,
                  uSuf: undefined,
                  exec1,
                },
                word2Spec: null,
              }
            }
          }
        }
      }
    } else if (caps === 2) {
      const inner = source.slice(1, -1)
      if (inner.startsWith('(\\d+) (') && inner.endsWith(')')) {
        const spec = inner.slice(7, -1)
        if (WORD_ALT_RE.test(spec)) {
          const wordSet = new Set<string>()
          let wordMask = 0
          for (const part of spec.split('|')) {
            const wc = part.charCodeAt(0) - 97
            if (wc >>> 0 < 26) wordMask |= 1 << wc
            if (part.endsWith('?')) {
              if (part.length >= 2) wordSet.add(part.slice(0, -2))
              wordSet.add(part.slice(0, -1))
            } else {
              wordSet.add(part)
            }
          }
          const exec2 = compileExec2(rule, callReplacer)
          if (exec2 !== null && wordSet.size > 0) {
            const firstWord = wordSet.values().next().value!
            const lastWord = [...wordSet][wordSet.size - 1]!
            const mFirst = pattern.exec(`2 ${firstWord}`)
            const mLast = pattern.exec(`12 ${lastWord}`)
            const okNeg = pattern.exec('2 __invalid__') === null && pattern.exec(`2x ${firstWord}`) === null
            if (
              mFirst?.[1] === '2' &&
              mFirst[2] === firstWord &&
              mLast?.[1] === '12' &&
              mLast[2] === lastWord &&
              okNeg
            ) {
              const { outPre, outMid, outSuf } = extractSimpleTemplate2(pattern, replacement)
              return {
                fallbackFn,
                numSpec: null,
                relSpec: null,
                word2Spec: { wordMask, wordSet, outPre, outMid, outSuf, exec2 },
              }
            }
          }
        }
      }
    }
  }
  return { fallbackFn, numSpec: null, relSpec: null, word2Spec: null }
}

const PATTERN_ANALYSIS_CACHE = new Map<string, PatternAnalysis>()

function splitCharCodes(
  chars: ReadonlySet<string> | undefined,
): [readonly number[] | null, ReadonlySet<string> | null] {
  if (!chars || chars.size === 0) return [null, null]
  const ascii: number[] = []
  let nonAscii: Set<string> | null = null
  for (const ch of chars) {
    const code = ch.charCodeAt(0)
    if (code < ASCII_LIMIT) ascii.push(code)
    else (nonAscii ??= new Set()).add(ch)
  }
  return [ascii, nonAscii]
}

function buildAsciiMask(chars: ReadonlySet<string> | undefined): [Uint32Array | null, ReadonlySet<string> | null] {
  const [codes, nonAscii] = splitCharCodes(chars)
  if (codes === null && nonAscii === null) return [null, null]
  const mask = new Uint32Array(4)
  if (codes) for (let i = 0; i < codes.length; i++) mask[codes[i]! >>> 5]! |= 1 << (codes[i]! & 31)
  return [mask, nonAscii]
}

function branchMatchesHead(b: CompiledBranch, ch0: string, c0: number): boolean {
  if (b.headMask === null && b.headNonAscii === null) return true
  if (c0 < ASCII_LIMIT) return b.headMask !== null && (b.headMask[c0 >>> 5]! & (1 << (c0 & 31))) !== 0
  return b.headNonAscii !== null && b.headNonAscii.has(ch0)
}

function branchMatchesTail(b: CompiledBranch, chLast: string, cLast: number): boolean {
  if (b.tailMask === null && b.tailNonAscii === null) return true
  if (cLast < ASCII_LIMIT) return b.tailMask !== null && (b.tailMask[cLast >>> 5]! & (1 << (cLast & 31))) !== 0
  return b.tailNonAscii !== null && b.tailNonAscii.has(chLast)
}

function commonPrefix(a: string, b: string): string {
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++
  return i === a.length ? a : a.slice(0, i)
}

function commonSuffix(a: string, b: string): string {
  const la = a.length
  const lb = b.length
  const n = Math.min(la, lb)
  let i = 0
  while (i < n && a.charCodeAt(la - 1 - i) === b.charCodeAt(lb - 1 - i)) i++
  return i === 0 ? '' : i === la ? a : a.slice(la - i)
}

function effectiveBranchSuffix(b: CompiledBranch, chLast: string): string {
  if (b.optTailChar === '') return b.suffix
  return chLast === b.optTailChar ? `${b.optStem}${b.optTailChar}` : b.optStem
}

function branchMatchesEdge(
  b: CompiledBranch,
  ch0: string,
  c0: number,
  c1: number,
  cp: number,
  chLast: string,
  cLast: number,
  quadMode: boolean,
): boolean {
  if (!branchMatchesHead(b, ch0, c0) || !branchMatchesTail(b, chLast, cLast)) return false
  if (!quadMode) return true
  if (b.maxLen < 2) return false
  if (b.head2 !== null && !b.head2.has((c0 << 7) | c1)) return false
  if (b.tail2 !== null && !b.tail2.has((cp << 7) | cLast)) return false
  if (b.prefix.length >= 2) {
    if (b.prefix.charCodeAt(1) !== c1) return false
  } else if (b.c1Mask !== null && (b.c1Mask[c1 >>> 5]! & (1 << (c1 & 31))) === 0) {
    return false
  }
  const suf = effectiveBranchSuffix(b, chLast)
  if (suf.length >= 2) {
    if (suf.charCodeAt(suf.length - 2) !== cp) return false
  } else if (b.penultMask !== null && (b.penultMask[cp >>> 5]! & (1 << (cp & 31))) === 0) {
    return false
  }
  return true
}

function specializeEntry(
  rule: FastCompiledRule,
  pos: number,
  ch0: string,
  c0: number,
  c1: number,
  cp: number,
  chLast: string,
  cLast: number,
  quadMode: boolean,
): QuadEntry | null {
  const matching: CompiledBranch[] = []
  for (let i = 0; i < rule.branches.length; i++) {
    const b = rule.branches[i]!
    if (branchMatchesEdge(b, ch0, c0, c1, cp, chLast, cLast, quadMode)) matching.push(b)
  }
  if (matching.length === 0) return null

  let minLen = matching[0]!.minLen
  let maxLen = matching[0]!.maxLen
  let prefix = matching[0]!.prefix
  const firstGuards = matching[0]!.guardPrefixes
  let suffix = effectiveBranchSuffix(matching[0]!, chLast)
  let anchor = matching[0]!.anchor

  for (let i = 1; i < matching.length; i++) {
    const b = matching[i]!
    if (b.minLen < minLen) minLen = b.minLen
    if (b.maxLen > maxLen) maxLen = b.maxLen
    if (prefix) prefix = b.prefix ? commonPrefix(prefix, b.prefix) : ''
    if (suffix) {
      const bSuf = effectiveBranchSuffix(b, chLast)
      suffix = bSuf ? commonSuffix(suffix, bSuf) : ''
    }
    if (anchor !== b.anchor) {
      if (anchor && b.anchor) {
        const cs = commonSuffix(anchor, b.anchor)
        const cp2 = commonPrefix(anchor, b.anchor)
        anchor = cs.length >= cp2.length ? cs : cp2
        if (anchor.length < ANCHOR_MIN_LEN || anchor === '  ') anchor = ''
      } else {
        anchor = ''
      }
    }
  }

  let filteredGuards: readonly string[] | null = null
  if (matching.length === 1) {
    if (firstGuards !== null) {
      const mg = firstGuards.filter(
        (p) => p.charCodeAt(0) === c0 && (!quadMode || p.length < 2 || p.charCodeAt(1) === c1),
      )
      if (mg.length === 0) return null
      if (mg.length === 1) {
        if (mg[0]!.length > prefix.length) prefix = mg[0]!
      } else {
        filteredGuards = mg
      }
    }
  } else {
    const collected: string[] = []
    let complete = true
    for (let i = 0; i < matching.length; i++) {
      const b = matching[i]!
      if (b.guardPrefixes !== null) {
        for (const gp of b.guardPrefixes) {
          if (gp.charCodeAt(0) === c0 && (!quadMode || gp.length < 2 || gp.charCodeAt(1) === c1)) {
            if (gp.length <= prefix.length) {
              complete = false
              break
            }
            if (!collected.includes(gp)) collected.push(gp)
          }
        }
        if (!complete) break
      } else if (b.prefix.length > prefix.length) {
        if (
          b.prefix.charCodeAt(0) === c0 &&
          (!quadMode || b.prefix.length < 2 || b.prefix.charCodeAt(1) === c1) &&
          !collected.includes(b.prefix)
        ) {
          collected.push(b.prefix)
        }
      } else {
        complete = false
        break
      }
      if (collected.length > MAX_BRANCHES) {
        complete = false
        break
      }
    }
    if (complete && collected.length > 0) {
      if (collected.length === 1) prefix = collected[0]!
      else filteredGuards = collected
    } else if (complete && collected.length === 0 && prefix === '') {
      return null
    }
  }

  if (quadMode && prefix.length >= 2 && prefix.charCodeAt(1) !== c1) return null
  if (quadMode && suffix.length >= 2 && suffix.charCodeAt(suffix.length - 2) !== cp) return null

  let c1Mask: Uint32Array | null = null
  let penultMask: Uint32Array | null = null
  if (!quadMode && maxLen >= 2) {
    let allHaveC1 = true
    for (let i = 0; i < matching.length; i++) {
      const b = matching[i]!
      if (b.maxLen >= 2 && b.c1Mask === null) {
        allHaveC1 = false
        break
      }
    }
    if (allHaveC1) {
      const combined = new Uint32Array(4)
      let any = false
      for (let i = 0; i < matching.length; i++) {
        const m = matching[i]!.c1Mask
        if (m === null) continue
        any = true
        combined[0] = combined[0]! | m[0]!
        combined[1] = combined[1]! | m[1]!
        combined[2] = combined[2]! | m[2]!
        combined[3] = combined[3]! | m[3]!
      }
      if (any) c1Mask = combined
    }
    if (suffix.length < 2) {
      const combined = new Uint32Array(4)
      let valid = true
      let any = false
      for (let i = 0; i < matching.length; i++) {
        const b = matching[i]!
        if (b.maxLen < 2) continue
        if (b.optTailChar !== '' && chLast === b.optTailChar && b.optStem.length >= 1) {
          const pc = b.optStem.charCodeAt(b.optStem.length - 1)
          if (pc < ASCII_LIMIT) {
            combined[pc >>> 5]! |= 1 << (pc & 31)
            any = true
            continue
          }
          valid = false
          break
        }
        const pm = b.penultMask
        if (pm === null) {
          valid = false
          break
        }
        any = true
        combined[0] = combined[0]! | pm[0]!
        combined[1] = combined[1]! | pm[1]!
        combined[2] = combined[2]! | pm[2]!
        combined[3] = combined[3]! | pm[3]!
      }
      if (valid && any) penultMask = combined
    }
  }

  if (anchor && (suffix.includes(anchor) || prefix.includes(anchor))) anchor = ''
  const kind: 0 | 1 | 2 | 3 = rule.numSpec !== null ? 1 : rule.relSpec !== null ? 2 : rule.word2Spec !== null ? 3 : 0
  if (kind === 2) anchor = ''

  return {
    pos,
    kind,
    fallbackFn: rule.fallbackFn,
    numSpec: rule.numSpec,
    relSpec: rule.relSpec,
    word2Spec: rule.word2Spec,
    prefix,
    p1: !quadMode && prefix.length >= 2 ? prefix.charCodeAt(1) : -1,
    p2: prefix.length >= 3 ? prefix.charCodeAt(2) : -1,
    guardPrefixes: filteredGuards,
    suffix,
    s2: !quadMode && suffix.length >= 2 ? suffix.charCodeAt(suffix.length - 2) : -1,
    s3: suffix.length >= 3 ? suffix.charCodeAt(suffix.length - 3) : -1,
    anchor,
    anchorComma: anchor.includes(','),
    minLen: Math.max(minLen, prefix.length, suffix.length, quadMode ? 2 : 0),
    maxLen,
    c1Mask,
    penultMask,
  }
}

function analyzePattern(pattern: RegExp): PatternAnalysis {
  const { source, flags } = pattern
  const cacheKey = `${flags}\0${source}`
  const cached = PATTERN_ANALYSIS_CACHE.get(cacheKey)
  if (cached) return cached

  const canAnalyze = !UNSUPPORTED_FLAGS_RE.test(flags) && source.startsWith('^')
  const exactCase = !PREFIX_UNSUPPORTED_FLAGS_RE.test(flags)
  const anchoredEnd = canAnalyze && isAnchoredEnd(source) && !hasTopLevelAlternative(pattern)
  const foldI = flags.includes('i')
  const hasBackref = BACKREF_RE.test(source)
  const seqBranches = anchoredEnd ? expandBranches(source.slice(1, -1), exactCase, hasBackref) : undefined

  const branches: CompiledBranch[] = []
  let anyWildHead = false
  const allAsciiHeads = new Set<number>()
  let nonAsciiHeads: Set<string> | null = null

  if (seqBranches && seqBranches.length > 0) {
    for (let bi = 0; bi < seqBranches.length; bi++) {
      const info = seqBranches[bi]!
      const headExact = foldAsciiSet(info.head, foldI)
      const c1Exact = foldAsciiSet(info.second, foldI)
      const penultExact = foldAsciiSet(info.penult, foldI)
      const tailExact = foldAsciiSet(info.tail, foldI)
      const [headCodes, headNa] = splitCharCodes(headExact)
      const [headMask] = buildAsciiMask(headExact)
      const [c1M, c1Na] = info.maxLen >= 2 ? buildAsciiMask(c1Exact) : [null, null]
      const c1Mask = c1Na !== null ? null : c1M
      const [penultM, penultNa] = info.maxLen >= 2 ? buildAsciiMask(penultExact) : [null, null]
      const penultMask = penultNa !== null ? null : penultM
      const [tailMask, tailNa] = buildAsciiMask(tailExact)
      if (headCodes === null && headNa === null) anyWildHead = true
      else {
        if (headCodes) for (let i = 0; i < headCodes.length; i++) allAsciiHeads.add(headCodes[i]!)
        if (headNa) for (const ch of headNa) (nonAsciiHeads ??= new Set()).add(ch)
      }
      branches.push({
        prefix: info.prefix,
        guardPrefixes: info.guardPrefixes,
        suffix: info.suffix,
        optTailChar: info.optTailChar,
        optStem: info.optStem,
        anchor: info.anchor,
        minLen: Math.max(info.minLen, info.prefix.length, info.suffix.length),
        maxLen: info.maxLen,
        headMask,
        headNonAscii: headNa,
        c1Mask,
        penultMask,
        tailMask,
        tailNonAscii: tailNa,
        head2: foldI ? null : (info.head2 ?? null),
        tail2: foldI ? null : (info.tail2 ?? null),
      })
    }
  } else {
    const fallbackHead = headSet(pattern) as Set<string> | undefined
    const prefix = literalPrefix(pattern)
    const [headCodes, headNa] = splitCharCodes(fallbackHead)
    const [headMask] = buildAsciiMask(fallbackHead)
    if (headCodes === null && headNa === null) anyWildHead = true
    else {
      if (headCodes) for (let i = 0; i < headCodes.length; i++) allAsciiHeads.add(headCodes[i]!)
      if (headNa) for (const ch of headNa) (nonAsciiHeads ??= new Set()).add(ch)
    }
    branches.push({
      prefix,
      guardPrefixes: null,
      suffix: '',
      optTailChar: '',
      optStem: '',
      anchor: '',
      minLen: prefix.length,
      maxLen: Infinity,
      headMask,
      headNonAscii: headNa,
      c1Mask: null,
      penultMask: null,
      tailMask: null,
      tailNonAscii: null,
      head2: null,
      tail2: null,
    })
  }

  const analysis: PatternAnalysis = {
    branches,
    anyWildHead,
    headCodes: anyWildHead || allAsciiHeads.size === 0 ? null : [...allAsciiHeads],
    headNonAscii: anyWildHead ? null : nonAsciiHeads,
    hasEmpty: branches.some((b) => b.minLen === 0),
  }
  if (PATTERN_ANALYSIS_CACHE.size >= MAX_PATTERN_CACHE) PATTERN_ANALYSIS_CACHE.clear()
  PATTERN_ANALYSIS_CACHE.set(cacheKey, analysis)
  return analysis
}

function buildSmallNumTable(ns: NumSpec): (string | undefined)[] | null {
  const tbl = new Array<string | undefined>(256)
  for (let k = 0; k < 256; k++) {
    const ks = String(k)
    const sTry = k === 1 || !ns.sufPlural ? ns.baseSuf : ns.sufPlural
    if (ns.pattern.test(`${ns.prefix}${ks}${sTry}`)) tbl[k] = ns.exec1(`${ns.prefix}${ks}${sTry}`, ks)
  }
  ns.smallTbl = tbl
  return tbl
}

function matchUnitIndexAt(text: string, uStart: number, uLen: number): number {
  const uc = text.charCodeAt(uStart)
  switch (uLen) {
    case 3:
      return uc === 0x64 && text.startsWith('day', uStart) ? 6 : -1
    case 4:
      return uc === 0x64
        ? text.startsWith('days', uStart)
          ? 7
          : -1
        : uc === 0x68
          ? text.startsWith('hour', uStart)
            ? 4
            : -1
          : uc === 0x77
            ? text.startsWith('week', uStart)
              ? 8
              : -1
            : uc === 0x79 && text.startsWith('year', uStart)
              ? 12
              : -1
    case 5:
      return uc === 0x68
        ? text.startsWith('hours', uStart)
          ? 5
          : -1
        : uc === 0x77
          ? text.startsWith('weeks', uStart)
            ? 9
            : -1
          : uc === 0x79
            ? text.startsWith('years', uStart)
              ? 13
              : -1
            : uc === 0x6d && text.startsWith('month', uStart)
              ? 10
              : -1
    case 6:
      return uc === 0x73
        ? text.startsWith('second', uStart)
          ? 0
          : -1
        : uc === 0x6d
          ? text.startsWith('months', uStart)
            ? 11
            : text.startsWith('minute', uStart)
              ? 2
              : -1
          : -1
    case 7:
      return uc === 0x6d
        ? text.startsWith('minutes', uStart)
          ? 3
          : -1
        : uc === 0x73 && text.startsWith('seconds', uStart)
          ? 1
          : -1
    default:
      return -1
  }
}

function evalNumEntry(e: QuadEntry, text: string, len: number): string | undefined {
  const ns = e.numSpec!
  const pLen = ns.pLen
  if (pLen === 0) {
    const d0 = text.charCodeAt(0) - 48
    if (d0 >= 0 && d0 <= 9) {
      let i = 1
      let val = d0
      if (ns.pureDigits) {
        while (i < len) {
          const c = text.charCodeAt(i) - 48
          if (c < 0 || c > 9) break
          if (i < 4) val = val * 10 + c
          i++
        }
      } else {
        let simpleDigits = true
        while (i < len) {
          const c = text.charCodeAt(i)
          if (c >= 0x30 && c <= 0x39) {
            if (simpleDigits && i < 4) val = val * 10 + (c - 0x30)
            i++
          } else if (c === 0x2c) {
            simpleDigits = false
            i++
          } else break
        }
        if (i < len) {
          const nc = text.charCodeAt(i)
          if (nc !== 0x20) {
            if (nc === 0x2e && i + 1 < len) {
              const dc = text.charCodeAt(i + 1)
              if (dc >= 0x30 && dc <= 0x39) {
                simpleDigits = false
                i += 2
                while (i < len) {
                  const c = text.charCodeAt(i)
                  if (c >= 0x30 && c <= 0x39) i++
                  else break
                }
              }
            }
            if (i < len) {
              const c = text.charCodeAt(i)
              if (c === 0x4b || c === 0x6b || c === 0x4d || c === 0x6d) {
                simpleDigits = false
                i++
              }
            }
          }
        }
        if (!simpleDigits) val = 256
      }
      const rem = len - i
      if (ns.sLen2 > 0 && rem === ns.sLen2 && text.endsWith(ns.sufPlural)) {
        if (ns.cacheable && val < 256 && (i === 1 || d0 > 0) && val !== 1) {
          const tbl = ns.smallTbl !== undefined ? ns.smallTbl : buildSmallNumTable(ns)
          const preHit = tbl?.[val]
          if (preHit !== undefined) return preHit
        }
        if (ns.outPre !== null) {
          return ns.outSuf === null ? ns.outPre : `${ns.outPre}${text.slice(0, i)}${ns.outSuf}`
        }
        return ns.exec1(text, text.slice(0, i))
      }
      if (rem === ns.sLen1 && text.endsWith(ns.baseSuf)) {
        if (ns.cacheable && val < 256 && (i === 1 || d0 > 0) && (val === 1 || !ns.sufPlural)) {
          const tbl = ns.smallTbl !== undefined ? ns.smallTbl : buildSmallNumTable(ns)
          const preHit = tbl?.[val]
          if (preHit !== undefined) return preHit
        }
        if (ns.outPre !== null) {
          return ns.outSuf === null ? ns.outPre : `${ns.outPre}${text.slice(0, i)}${ns.outSuf}`
        }
        return ns.exec1(text, text.slice(0, i))
      }
    }
    return ns.safeBoundary ? undefined : e.fallbackFn(text)
  }

  let endIdx = -1
  let isPlural = false
  if (
    ns.sLen2 > 0 &&
    len > pLen + ns.sLen2 &&
    (ns.pureDigits ? isPureDigitsSlice(text, pLen, len - ns.sLen2) : isNumKmSlice(text, pLen, len - ns.sLen2)) &&
    text.startsWith(ns.prefix) &&
    text.endsWith(ns.sufPlural)
  ) {
    endIdx = len - ns.sLen2
    isPlural = true
  } else if (
    len > pLen + ns.sLen1 &&
    (ns.pureDigits ? isPureDigitsSlice(text, pLen, len - ns.sLen1) : isNumKmSlice(text, pLen, len - ns.sLen1)) &&
    text.startsWith(ns.prefix) &&
    text.endsWith(ns.baseSuf)
  ) {
    endIdx = len - ns.sLen1
  }
  if (endIdx > pLen) {
    const dLen = endIdx - pLen
    if (ns.cacheable && dLen <= 3) {
      const b0 = text.charCodeAt(pLen) - 48
      const b1 = dLen >= 2 ? text.charCodeAt(pLen + 1) - 48 : 0
      const b2 = dLen === 3 ? text.charCodeAt(pLen + 2) - 48 : 0
      if ((b0 | b1 | b2) >= 0 && b0 <= 9 && b1 <= 9 && b2 <= 9 && (dLen === 1 || b0 > 0)) {
        const val = dLen === 1 ? b0 : dLen === 2 ? b0 * 10 + b1 : b0 * 100 + b1 * 10 + b2
        if (val < 256 && ((val === 1 && !isPlural) || (val !== 1 && (isPlural || !ns.sufPlural)))) {
          const tbl = ns.smallTbl !== undefined ? ns.smallTbl : buildSmallNumTable(ns)
          const preHit = tbl?.[val]
          if (preHit !== undefined) return preHit
        }
      }
    }
    if (ns.outPre !== null) {
      return ns.outSuf === null ? ns.outPre : `${ns.outPre}${text.slice(pLen, endIdx)}${ns.outSuf}`
    }
    return ns.exec1(text, text.slice(pLen, endIdx))
  }
  return ns.safeBoundary ? undefined : e.fallbackFn(text)
}

function isKnownMonthStart(c0: number, c1: number): boolean {
  switch (c0) {
    case 0x4a:
      return c1 === 0x61 || c1 === 0x75
    case 0x46:
      return c1 === 0x65
    case 0x4d:
      return c1 === 0x61
    case 0x41:
      return c1 === 0x70 || c1 === 0x75
    case 0x53:
      return c1 === 0x65
    case 0x4f:
      return c1 === 0x63
    case 0x4e:
      return c1 === 0x6f
    case 0x44:
      return c1 === 0x65
    default:
      return false
  }
}

function canMatchNonAgoTimeSource(text: string, pLen: number, len: number): boolean {
  const rem = len - pLen
  if (rem < 3) return false
  const c = text.charCodeAt(pLen)
  if (c >= 0x30 && c <= 0x39) {
    const c1 = text.charCodeAt(pLen + 1)
    if (c1 === 0x20) return rem >= 10 && isKnownMonthStart(text.charCodeAt(pLen + 2), text.charCodeAt(pLen + 3))
    if (c1 >= 0x30 && c1 <= 0x39 && rem >= 11 && text.charCodeAt(pLen + 2) === 0x20) {
      return isKnownMonthStart(text.charCodeAt(pLen + 3), text.charCodeAt(pLen + 4))
    }
    return false
  }
  switch (c) {
    case 0x69:
      return text.startsWith('in ', pLen)
    case 0x6f:
      return text.startsWith('on ', pLen)
    case 0x6a:
      return rem === 8 && text.startsWith('just now', pLen)
    case 0x6e:
      return rem === 3 ? text.startsWith('now', pLen) : rem >= 9 && text.startsWith('next ', pLen)
    case 0x79:
      return rem === 9 && text.startsWith('yesterday', pLen)
    case 0x74:
      return text.startsWith('today', pLen) || text.startsWith('tomorrow', pLen) || text.startsWith('this ', pLen)
    case 0x6c:
      return rem >= 9 && text.startsWith('last ', pLen)
    default:
      return rem >= 5 && isKnownMonthStart(c, text.charCodeAt(pLen + 1))
  }
}

function buildRelAgoTable(rs: RelAgoSpec): string[] | null {
  const uTable = new Array<string>(7 * 64)
  const uPre = new Array<string>(7)
  const uSuf = new Array<string>(7)
  const p0 = rs.p0
  const p1 = rs.p1
  const exec1 = rs.exec1
  for (let u = 0; u < 7; u++) {
    const un = REL_UNITS[u]!
    const r1 = exec1(`${p0}1 ${un} ago`, `1 ${un} ago`)
    const r2 = exec1(`${p0}2 ${un}s ago`, `2 ${un}s ago`)
    const r3 = exec1(`${p0}3 ${un}s ago`, `3 ${un}s ago`)
    const r42 = exec1(`${p0}42 ${un}s ago`, `42 ${un}s ago`)
    if (
      r1 === undefined ||
      r2 === undefined ||
      r3 === undefined ||
      r42 === undefined ||
      (rs.two && exec1(`${p1}3 ${un}s ago`, `3 ${un}s ago`) !== r3)
    ) {
      rs.uTable = null
      rs.uPre = null
      rs.uSuf = null
      return null
    }
    const p3 = r3.indexOf('3')
    if (p3 < 0 || `${r3.slice(0, p3)}42${r3.slice(p3 + 1)}` !== r42) {
      rs.uTable = null
      rs.uPre = null
      rs.uSuf = null
      return null
    }
    const pre = r3.slice(0, p3)
    const suf = r3.slice(p3 + 1)
    uPre[u] = pre
    uSuf[u] = suf
    uTable[(u << 6) | 1] = r1
    uTable[(u << 6) | 2] = r2
    for (let n = 3; n <= 60; n++) uTable[(u << 6) | n] = `${pre}${n}${suf}`
  }
  rs.uTable = uTable
  rs.uPre = uPre
  rs.uSuf = uSuf
  return uTable
}

function evalRelAgoEntry(e: QuadEntry, text: string, len: number): string | undefined {
  const rs = e.relSpec!
  const pLen = rs.pLen
  if (rs.two ? !text.startsWith(rs.p0) && !text.startsWith(rs.p1) : pLen > 0 && !text.startsWith(rs.p0)) {
    return undefined
  }
  if (
    len - pLen >= 9 &&
    text.charCodeAt(len - 1) === 0x6f &&
    text.charCodeAt(len - 2) === 0x67 &&
    text.charCodeAt(len - 3) === 0x61 &&
    text.charCodeAt(len - 4) === 0x20
  ) {
    const d0 = text.charCodeAt(pLen)
    if (d0 >= 0x31 && d0 <= 0x39) {
      const uTbl = rs.uTable !== undefined ? rs.uTable : rs.cacheable ? buildRelAgoTable(rs) : (rs.uTable = null)
      if (uTbl !== null) {
        let num = d0 - 0x30
        let sp = pLen + 1
        while (sp < len) {
          const c = text.charCodeAt(sp)
          if (c === 0x20) break
          if (c < 0x30 || c > 0x39) {
            sp = -1
            break
          }
          if (sp - pLen < 15) num = num * 10 + (c - 0x30)
          sp++
        }
        if (sp > 0 && sp - pLen < 15 && sp < len - 4) {
          const packed = matchUnitIndexAt(text, sp + 1, len - 4 - (sp + 1))
          if (packed >= 0) {
            const u = packed >>> 1
            const plural = packed & 1
            if (num === 1 && plural === 0) return uTbl[(u << 6) | 1]!
            if (num >= 2 && num <= 60 && plural === 1) return uTbl[(u << 6) | num]!
            if (num >= 61 && num <= 999 && plural === 1) return `${rs.uPre![u]!}${num}${rs.uSuf![u]!}`
            return rs.exec1(text, pLen === 0 ? text : text.slice(pLen))
          }
        }
      } else if (isPastRelativeAgoAt(text, pLen)) {
        return rs.exec1(text, pLen === 0 ? text : text.slice(pLen))
      }
    } else if (d0 >= 0x30 && d0 <= 0x39 && !rs.cacheable && isPastRelativeAgoAt(text, pLen)) {
      return rs.exec1(text, pLen === 0 ? text : text.slice(pLen))
    }
  }
  if (rs.exactTimeSource && !text.endsWith(' ago') && !canMatchNonAgoTimeSource(text, pLen, len)) {
    return undefined
  }
  return e.fallbackFn(text)
}

function evalWord2Entry(e: QuadEntry, text: string, len: number): string | undefined {
  if (len < 3) return undefined
  const c0 = text.charCodeAt(0)
  if (c0 < 0x30 || c0 > 0x39) return undefined
  const ws = e.word2Spec!
  let sp = 1
  while (sp < len) {
    const c = text.charCodeAt(sp)
    if (c === 0x20) break
    if (c < 0x30 || c > 0x39) return undefined
    sp++
  }
  if (sp >= len - 1) return undefined
  const wc = text.charCodeAt(sp + 1) - 97
  if (wc >>> 0 >= 26 || (ws.wordMask & (1 << wc)) === 0) return undefined
  const g2 = text.slice(sp + 1)
  if (!ws.wordSet.has(g2)) return undefined
  if (ws.outPre !== null) return `${ws.outPre}${text.slice(0, sp)}${ws.outMid!}${g2}${ws.outSuf!}`
  return ws.exec2(text, text.slice(0, sp), g2)
}

function evalEntry(
  e: QuadEntry,
  text: string,
  len: number,
  check2: boolean,
  commaState: number,
): readonly [string | undefined, number] {
  if (len < e.minLen || len > e.maxLen) return [undefined, commaState]
  if (e.s3 >= 0 && text.charCodeAt(len - 3) !== e.s3) return [undefined, commaState]
  if (e.p2 >= 0 && text.charCodeAt(2) !== e.p2) return [undefined, commaState]
  if (check2 && e.kind === 0) {
    if (e.p1 >= 0) {
      if (text.charCodeAt(1) !== e.p1) return [undefined, commaState]
    } else if (e.c1Mask !== null && len >= 2) {
      const c1 = text.charCodeAt(1)
      if (c1 >= ASCII_LIMIT || (e.c1Mask[c1 >>> 5]! & (1 << (c1 & 31))) === 0) return [undefined, commaState]
    }
    if (e.s2 >= 0) {
      if (text.charCodeAt(len - 2) !== e.s2) return [undefined, commaState]
    } else if (e.penultMask !== null && len >= 2) {
      const cp = text.charCodeAt(len - 2)
      if (cp >= ASCII_LIMIT || (e.penultMask[cp >>> 5]! & (1 << (cp & 31))) === 0) return [undefined, commaState]
    }
  }
  const kind = e.kind
  if (kind === 1) return [evalNumEntry(e, text, len), commaState]
  if (kind === 2) {
    if (check2 && e.s2 >= 0 && text.charCodeAt(len - 2) !== e.s2) return [undefined, commaState]
    if (e.suffix.length > 3 && !text.endsWith(e.suffix)) return [undefined, commaState]
    return [evalRelAgoEntry(e, text, len), commaState]
  }
  if (kind === 3) return [evalWord2Entry(e, text, len), commaState]

  if (e.prefix.length > (check2 ? 3 : 2) && !text.startsWith(e.prefix)) return [undefined, commaState]
  if (e.guardPrefixes !== null) {
    let gh = false
    const gp = e.guardPrefixes
    for (let g = 0; g < gp.length; g++) {
      if (text.startsWith(gp[g]!)) {
        gh = true
        break
      }
    }
    if (!gh) return [undefined, commaState]
  }
  if ((e.s2 >= 0 || !check2 ? e.suffix.length > 3 : e.suffix.length > 1) && !text.endsWith(e.suffix)) {
    return [undefined, commaState]
  }
  if (e.anchor !== '') {
    if (e.anchorComma) {
      if (commaState === 0) commaState = text.includes(',') ? 2 : 1
      if (commaState === 1) return [undefined, commaState]
    }
    if (!text.includes(e.anchor)) return [undefined, commaState]
  }
  return [e.fallbackFn(text), commaState]
}

const ESCAPE_RE_SRC = /[.*+?^${}()|[\]\\]/g

function isWildBothBranch(b: CompiledBranch): boolean {
  return (
    b.headMask === null &&
    b.headNonAscii === null &&
    b.tailMask === null &&
    b.tailNonAscii === null &&
    b.c1Mask === null &&
    b.penultMask === null &&
    b.head2 === null &&
    b.tail2 === null &&
    b.prefix === '' &&
    b.guardPrefixes === null &&
    b.suffix === '' &&
    b.optTailChar === '' &&
    b.anchor.length >= 2
  )
}

interface WildRuleEntry {
  readonly pos: number
  readonly entry: QuadEntry
  readonly anchor: string
  readonly minLen: number
  readonly maxLen: number
  readonly fallbackFn: FastMatcherFn
}

export function createRegExpLookup(
  rules: readonly RegExpRule[],
  callReplacer?: (source: string, fn: () => string) => string | undefined,
): RegExpLookup {
  if (rules.length === 0) return { match: () => undefined }
  for (let i = 0; i < rules.length; i++) {
    const p = rules[i]![0]
    if (Object.getPrototypeOf(p) !== RegExp.prototype || Object.hasOwn(p, 'exec')) {
      const entries = rules.map((rule) => {
        const isGlobalStr = typeof rule[1] === 'string' && rule[0].global
        const globalSteps = isGlobalStr
          ? !(rule[1] as string).includes('$')
            ? [rule[1] as string]
            : buildTemplateSteps(rule[0], rule[1] as string)
          : null
        return {
          rule,
          stateful: rule[0].global || rule[0].sticky,
          head: headSet(rule[0]),
          prefix: literalPrefix(rule[0]),
          strExec: typeof rule[1] === 'string' && !rule[0].global ? compileRuleReplacement(rule, callReplacer) : null,
          globalSteps,
        }
      })
      return {
        match(text) {
          const first = text.charAt(0)
          for (let j = 0; j < entries.length; j++) {
            const { rule, stateful, head, prefix, strExec, globalSteps } = entries[j]!
            if (head && !head.has(first)) continue
            if (prefix && !text.startsWith(prefix)) continue
            if (typeof rule[1] === 'string' && rule[0].global) {
              if (stateful) rule[0].lastIndex = 0
              if (globalSteps !== null) {
                let matched = false
                const out = text.replace(rule[0], (...args) => {
                  matched = true
                  let seg = ''
                  for (let k = 0; k < globalSteps.length; k++) {
                    const s = globalSteps[k]!
                    if (typeof s === 'string') seg += s
                    else seg += (args[s] as string | undefined) ?? (s < args.length - 2 ? '' : `$${s}`)
                  }
                  return seg
                })
                if (stateful) rule[0].lastIndex = 0
                if (matched) return out
                continue
              }
              const out = text.replace(rule[0], rule[1])
              if (stateful) rule[0].lastIndex = 0
              if (out !== text) return out
              if (rule[0].exec(text) !== null) {
                if (stateful) rule[0].lastIndex = 0
                return out
              }
              if (stateful) rule[0].lastIndex = 0
              continue
            }
            if (stateful) rule[0].lastIndex = 0
            const m = rule[0].exec(text)
            if (stateful) rule[0].lastIndex = 0
            if (!m) continue
            if (strExec) return strExec(text, m)
            const r = callFnMatch(rule[1] as (...a: string[]) => string, text, m, callReplacer)
            if (r !== undefined) return r
          }
          return undefined
        },
      }
    }
  }

  const compiledFull: FastCompiledRule[] = new Array(rules.length)
  const compiledIndexed: FastCompiledRule[] = new Array(rules.length)
  const asciiHeadBuckets: number[][] = Array.from({ length: ASCII_LIMIT }, () => [])
  const nonAsciiHeadBuckets = new Map<string, number[]>()
  const wildHeadIndices: number[] = []
  const wildHeadNoDeferIndices: number[] = []
  const emptyRules: FastCompiledRule[] = []
  const wildEntries: WildRuleEntry[] = []

  for (let pos = 0; pos < rules.length; pos++) {
    const rule = rules[pos]!
    const info = analyzePattern(rule[0])
    const execReplace = compileRuleReplacement(rule, callReplacer)
    const fast = compileRuleFast(rule, execReplace, callReplacer)
    const fullEntry: FastCompiledRule = { ...fast, branches: info.branches }
    compiledFull[pos] = fullEntry

    const nonWildBranches: CompiledBranch[] = []
    const wildBothBranches: CompiledBranch[] = []
    for (let bi = 0; bi < info.branches.length; bi++) {
      const b = info.branches[bi]!
      if (isWildBothBranch(b)) wildBothBranches.push(b)
      else nonWildBranches.push(b)
    }

    const idxEntry: FastCompiledRule =
      wildBothBranches.length === 0 ? fullEntry : { ...fast, branches: nonWildBranches }
    compiledIndexed[pos] = idxEntry

    if (wildBothBranches.length > 0) {
      const dummyPosEntry = specializeEntry(
        { ...fast, branches: wildBothBranches },
        pos,
        'a',
        97,
        97,
        97,
        'a',
        97,
        true,
      )
      if (dummyPosEntry !== null && dummyPosEntry.anchor.length >= 2) {
        wildEntries.push({
          pos,
          entry: dummyPosEntry,
          anchor: dummyPosEntry.anchor,
          minLen: dummyPosEntry.minLen,
          maxLen: dummyPosEntry.maxLen,
          fallbackFn: fast.fallbackFn,
        })
      } else {
        // Could not consolidate multiple wildBoth branches cleanly; keep them non-deferred
        compiledIndexed[pos] = fullEntry
      }
    }

    if (info.hasEmpty) emptyRules.push(fullEntry)
    if (info.anyWildHead || (info.headCodes === null && info.headNonAscii === null)) {
      wildHeadIndices.push(pos)
      if (compiledIndexed[pos]!.branches.length > 0) wildHeadNoDeferIndices.push(pos)
    } else {
      if (info.headCodes)
        for (let i = 0; i < info.headCodes.length; i++) asciiHeadBuckets[info.headCodes[i]!]!.push(pos)
      if (info.headNonAscii) {
        for (const ch of info.headNonAscii) {
          let list = nonAsciiHeadBuckets.get(ch)
          if (!list) nonAsciiHeadBuckets.set(ch, (list = []))
          list.push(pos)
        }
      }
    }
  }

  const hasDeferredWild = wildEntries.length > 0
  const minWildPos = hasDeferredWild ? wildEntries[0]!.pos : Infinity
  let minWildMinLen = Infinity
  for (let i = 0; i < wildEntries.length; i++) {
    if (wildEntries[i]!.minLen < minWildMinLen) minWildMinLen = wildEntries[i]!.minLen
  }
  const uniqueWildAnchors: string[] = []
  for (let i = 0; i < wildEntries.length; i++) {
    const a = wildEntries[i]!.anchor
    if (!uniqueWildAnchors.includes(a)) uniqueWildAnchors.push(a)
  }
  const wildAnchorSource =
    uniqueWildAnchors.length > 0 ? uniqueWildAnchors.map((a) => a.replace(ESCAPE_RE_SRC, '\\$&')).join('|') : undefined

  const headIndexedCache: (readonly number[] | undefined)[] = new Array(ASCII_LIMIT)
  const headFullCache: (readonly number[] | undefined)[] = new Array(ASCII_LIMIT)
  // Direct slots only memoize specialization. An exact four-character key check
  // and the bounded overflow map preserve rule order on every collision.
  const QUAD_BITS = 9
  const QUAD_SIZE = 1 << QUAD_BITS
  const QUAD_MASK = QUAD_SIZE - 1
  const quadKeys = new Int32Array(QUAD_SIZE).fill(-1)
  const quadSingle: (QuadEntry | null)[] = new Array<QuadEntry | null>(QUAD_SIZE).fill(null)
  const quadLists: (readonly QuadEntry[] | null)[] = new Array<readonly QuadEntry[] | null>(QUAD_SIZE).fill(null)
  const quadDeferred = new Uint8Array(QUAD_SIZE)
  const quadOverflow = new Map<number, { readonly list: readonly QuadEntry[] | null; readonly deferred: 0 | 1 }>()
  const singleCharCache: (readonly QuadEntry[] | null | undefined)[] = new Array(ASCII_LIMIT)
  const nonAsciiCellCache = new Map<string, readonly QuadEntry[] | null>()

  function headPosForChar(ch: string, code: number, deferWild: boolean): readonly number[] {
    if (code < ASCII_LIMIT) {
      const cache = deferWild ? headIndexedCache : headFullCache
      let cached = cache[code]
      if (cached) return cached
      const own = asciiHeadBuckets[code]!
      const wild = deferWild ? wildHeadNoDeferIndices : wildHeadIndices
      cached = own.length === 0 ? wild : mergeOrdered(own, wild)
      cache[code] = cached
      return cached
    }
    const own = nonAsciiHeadBuckets.get(ch)
    const wild = deferWild ? wildHeadNoDeferIndices : wildHeadIndices
    return own ? mergeOrdered(own, wild) : wild
  }

  function resolveNonQuad(ch0: string, c0: number, chLast: string, cLast: number): readonly QuadEntry[] | null {
    const positions = headPosForChar(ch0, c0, false)
    const out: QuadEntry[] = []
    for (let i = 0; i < positions.length; i++) {
      const pos = positions[i]!
      const spec = specializeEntry(compiledFull[pos]!, pos, ch0, c0, -1, -1, chLast, cLast, false)
      if (spec !== null) out.push(spec)
    }
    return out.length === 0 ? null : out
  }

  function resolveQuadSlot(
    ch0: string,
    c0: number,
    c1: number,
    cp: number,
    chLast: string,
    cLast: number,
  ): { readonly list: readonly QuadEntry[] | null; readonly deferred: 0 | 1 } {
    if (!hasDeferredWild) {
      const positions = headPosForChar(ch0, c0, false)
      const out: QuadEntry[] = []
      for (let i = 0; i < positions.length; i++) {
        const pos = positions[i]!
        const spec = specializeEntry(compiledFull[pos]!, pos, ch0, c0, c1, cp, chLast, cLast, true)
        if (spec !== null) out.push(spec)
      }
      return { list: out.length === 0 ? null : out, deferred: 0 }
    }
    const positions = headPosForChar(ch0, c0, true)
    const out: QuadEntry[] = []
    for (let i = 0; i < positions.length; i++) {
      const pos = positions[i]!
      const spec = specializeEntry(compiledIndexed[pos]!, pos, ch0, c0, c1, cp, chLast, cLast, true)
      if (spec !== null) out.push(spec)
    }
    return { list: out.length === 0 ? null : out, deferred: 1 }
  }

  function resolveHitWithWild(hit: string, hitPos: number, text: string, len: number, fromPos = minWildPos): string {
    if (hitPos > fromPos && len >= minWildMinLen) {
      for (let i = 0; i < wildEntries.length; i++) {
        const w = wildEntries[i]!
        if (w.pos >= hitPos) break
        if (w.pos < fromPos) continue
        if (len >= w.minLen && len <= w.maxLen && text.includes(w.anchor)) {
          const wh = w.fallbackFn(text)
          if (wh !== undefined) return wh
        }
      }
    }
    return hit
  }

  function matchSingle(text: string): string | undefined {
    const c0 = text.charCodeAt(0)
    const ch0 = text[0]!
    let list: readonly QuadEntry[] | null | undefined
    if (c0 < ASCII_LIMIT) {
      list = singleCharCache[c0]
      if (list === undefined) list = singleCharCache[c0] = resolveNonQuad(ch0, c0, ch0, c0)
    } else {
      const k = `${ch0}|${ch0}`
      list = nonAsciiCellCache.get(k)
      if (list === undefined) {
        if (nonAsciiCellCache.size >= 4096) nonAsciiCellCache.clear()
        list = resolveNonQuad(ch0, c0, ch0, c0)
        nonAsciiCellCache.set(k, list)
      }
    }
    if (list === null) return undefined
    let cs = 0
    for (let i = 0; i < list.length; i++) {
      const res = evalEntry(list[i]!, text, 1, true, cs)
      if (res[0] !== undefined) return res[0]
      cs = res[1]
    }
    return undefined
  }

  function matchNonAscii(text: string, len: number, c0: number, cLast: number): string | undefined {
    const ch0 = text[0]!
    const chLast = text[len - 1]!
    const k = `${ch0}|${chLast}`
    let list = nonAsciiCellCache.get(k)
    if (list === undefined) {
      if (nonAsciiCellCache.size >= 4096) nonAsciiCellCache.clear()
      list = resolveNonQuad(ch0, c0, chLast, cLast)
      nonAsciiCellCache.set(k, list)
    }
    if (list === null) return undefined
    let cs = 0
    for (let i = 0; i < list.length; i++) {
      const res = evalEntry(list[i]!, text, len, true, cs)
      if (res[0] !== undefined) return res[0]
      cs = res[1]
    }
    return undefined
  }

  function matchWild(text: string): string | undefined {
    const len = text.length
    for (let i = 0; i < wildEntries.length; i++) {
      const w = wildEntries[i]!
      if (len < w.minLen || len > w.maxLen) continue
      if (!text.includes(w.anchor)) continue
      const hit = w.fallbackFn(text)
      if (hit !== undefined) return hit
    }
    return undefined
  }

  function matchFast(text: string): string | null | undefined {
    const len = text.length
    if (len === 0) {
      for (let i = 0; i < emptyRules.length; i++) {
        const hit = emptyRules[i]!.fallbackFn(text)
        if (hit !== undefined) return hit
      }
      return null
    }
    if (len === 1) return matchSingle(text) ?? null
    const c0 = text.charCodeAt(0)
    const cLast = text.charCodeAt(len - 1)
    const c1 = text.charCodeAt(1)
    const cp = text.charCodeAt(len - 2)
    if ((c0 | cLast | c1 | cp) < ASCII_LIMIT) {
      const qKey = (c0 << 21) | (c1 << 14) | (cp << 7) | cLast
      const slot = (Math.imul(qKey, 0x9e3779b1) >>> (32 - QUAD_BITS)) & QUAD_MASK
      let single: QuadEntry | null
      let list: readonly QuadEntry[] | null
      let deferred: number
      if (quadKeys[slot] === qKey) {
        single = quadSingle[slot]!
        list = quadLists[slot]!
        deferred = quadDeferred[slot]!
      } else {
        let resolved = quadOverflow.get(qKey)
        if (resolved === undefined) {
          if (quadOverflow.size >= 4096) quadOverflow.clear()
          resolved = resolveQuadSlot(text[0]!, c0, c1, cp, text[len - 1]!, cLast)
          quadOverflow.set(qKey, resolved)
        }
        quadKeys[slot] = qKey
        const rList = resolved.list
        single = rList !== null && rList.length === 1 ? rList[0]! : null
        list = rList !== null && rList.length > 1 ? rList : null
        deferred = resolved.deferred
        quadSingle[slot] = single
        quadLists[slot] = list
        quadDeferred[slot] = deferred
      }
      let checkedWildPos = minWildPos
      const wildBefore = (limitPos: number): string | undefined => {
        if (deferred !== 1 || limitPos <= checkedWildPos || len < minWildMinLen) return undefined
        for (let wi = 0; wi < wildEntries.length; wi++) {
          const w = wildEntries[wi]!
          if (w.pos >= limitPos) break
          if (w.pos < checkedWildPos) continue
          if (len >= w.minLen && len <= w.maxLen && text.includes(w.anchor)) {
            const wh = w.fallbackFn(text)
            if (wh !== undefined) return wh
          }
        }
        checkedWildPos = limitPos
        return undefined
      }
      if (single !== null) {
        const e = single
        if (len < e.minLen || len > e.maxLen) return deferred === 1 ? undefined : null
        if (e.s3 >= 0 && text.charCodeAt(len - 3) !== e.s3) return deferred === 1 ? undefined : null
        if (e.p2 >= 0 && text.charCodeAt(2) !== e.p2) return deferred === 1 ? undefined : null
        const kind = e.kind
        let hit: string | undefined
        if (kind === 1) {
          if (!e.numSpec!.cacheable) {
            const wh = wildBefore(e.pos)
            if (wh !== undefined) return wh
          }
          hit = evalNumEntry(e, text, len)
        } else if (kind === 2) {
          if (e.suffix.length > 3 && !text.endsWith(e.suffix)) return deferred === 1 ? undefined : null
          if (!e.relSpec!.cacheable) {
            const wh = wildBefore(e.pos)
            if (wh !== undefined) return wh
          }
          hit = evalRelAgoEntry(e, text, len)
        } else if (kind === 3) {
          if (e.word2Spec!.outPre === null) {
            const wh = wildBefore(e.pos)
            if (wh !== undefined) return wh
          }
          hit = evalWord2Entry(e, text, len)
        } else {
          if (e.prefix.length > 3 && !text.startsWith(e.prefix)) return deferred === 1 ? undefined : null
          if (e.guardPrefixes !== null) {
            let gh = false
            const gp = e.guardPrefixes
            for (let g = 0; g < gp.length; g++) {
              if (text.startsWith(gp[g]!)) {
                gh = true
                break
              }
            }
            if (!gh) return deferred === 1 ? undefined : null
          }
          if (e.suffix.length > 3 && !text.endsWith(e.suffix)) return deferred === 1 ? undefined : null
          if (e.anchor !== '' && !text.includes(e.anchor)) return deferred === 1 ? undefined : null
          const wh = wildBefore(e.pos)
          if (wh !== undefined) return wh
          hit = e.fallbackFn(text)
        }
        if (hit !== undefined) return deferred === 1 ? resolveHitWithWild(hit, e.pos, text, len, checkedWildPos) : hit
        return deferred === 1 ? undefined : null
      }
      if (list === null) return deferred === 1 ? undefined : null
      const n = list.length
      let commaState = 0
      for (let i = 0; i < n; i++) {
        const e = list[i]!
        if (len < e.minLen || len > e.maxLen) continue
        if (e.s3 >= 0 && text.charCodeAt(len - 3) !== e.s3) continue
        if (e.p2 >= 0 && text.charCodeAt(2) !== e.p2) continue
        const kind = e.kind
        if (kind === 1) {
          if (!e.numSpec!.cacheable) {
            const wh = wildBefore(e.pos)
            if (wh !== undefined) return wh
          }
          const hit = evalNumEntry(e, text, len)
          if (hit !== undefined) return deferred === 1 ? resolveHitWithWild(hit, e.pos, text, len, checkedWildPos) : hit
          continue
        }
        if (kind === 2) {
          if (e.suffix.length > 3 && !text.endsWith(e.suffix)) continue
          if (!e.relSpec!.cacheable) {
            const wh = wildBefore(e.pos)
            if (wh !== undefined) return wh
          }
          const hit = evalRelAgoEntry(e, text, len)
          if (hit !== undefined) return deferred === 1 ? resolveHitWithWild(hit, e.pos, text, len, checkedWildPos) : hit
          continue
        }
        if (kind === 3) {
          if (e.word2Spec!.outPre === null) {
            const wh = wildBefore(e.pos)
            if (wh !== undefined) return wh
          }
          const hit = evalWord2Entry(e, text, len)
          if (hit !== undefined) return deferred === 1 ? resolveHitWithWild(hit, e.pos, text, len, checkedWildPos) : hit
          continue
        }
        if (e.prefix.length > 3 && !text.startsWith(e.prefix)) continue
        if (e.guardPrefixes !== null) {
          let gh = false
          const gp = e.guardPrefixes
          for (let g = 0; g < gp.length; g++) {
            if (text.startsWith(gp[g]!)) {
              gh = true
              break
            }
          }
          if (!gh) continue
        }
        if (e.suffix.length > 3 && !text.endsWith(e.suffix)) continue
        if (e.anchor !== '') {
          if (e.anchorComma) {
            if (commaState === 0) commaState = text.includes(',') ? 2 : 1
            if (commaState === 1) continue
          }
          if (!text.includes(e.anchor)) continue
        }
        const wh = wildBefore(e.pos)
        if (wh !== undefined) return wh
        const hit = e.fallbackFn(text)
        if (hit !== undefined) return deferred === 1 ? resolveHitWithWild(hit, e.pos, text, len, checkedWildPos) : hit
      }
      return deferred === 1 ? undefined : null
    }
    return matchNonAscii(text, len, c0, cLast) ?? null
  }

  return {
    wildAnchorSource,
    matchFast: wildAnchorSource !== undefined ? matchFast : undefined,
    matchWild: wildAnchorSource !== undefined ? matchWild : undefined,
    match(text) {
      const r = matchFast(text)
      if (typeof r === 'string') return r
      return r === undefined ? matchWild(text) : undefined
    },
  }
}
