/**
 * 30 语短句判别：先按 Unicode 书写系统分族，再用语种专属字符与整数权重的短词/词尾投票。
 * 权重由 scripts/lang-learn/train-langid.py 在 Colab 上训练，产物见 language-detect-model.ts。
 * 桌面 Chrome 提供 self.LanguageDetector 时，detectLanguageAsync 以它为准、本地判别兜底。
 */
import { hanVariantCounts } from '../shared/s2tw'
import type { LanguageCode } from './language-catalog'
import { LANGUAGE_DETECT_MODEL } from './language-detect-model'

type Table = ReadonlyMap<string, number>

/** 拉丁字母组的类别；印尼语与马来语先合为 idms，再由二级表区分 */
type LatinClass = LanguageCode | 'idms'

interface Model {
  readonly latin: ReadonlyArray<readonly [LatinClass, Table]>
  readonly ru: Table
  readonly uk: Table
  readonly id: Table
  readonly ms: Table
}

function parseTable(body: string): Table {
  const table = new Map<string, number>()
  for (const group of body.split('|')) {
    const match = /^-?\d/.exec(group)
    if (match === null) continue
    const weight = Number(match[0])
    for (const feature of group.slice(match[0].length).split(' ')) if (feature !== '') table.set(feature, weight)
  }
  return table
}

let model: Model | undefined

function loadModel(): Model {
  if (model) return model
  const latin: Array<readonly [LatinClass, Table]> = []
  const second: Record<'ru' | 'uk' | 'id' | 'ms', Table> = {
    ru: new Map(),
    uk: new Map(),
    id: new Map(),
    ms: new Map(),
  }
  for (const line of LANGUAGE_DETECT_MODEL.split('\n')) {
    const eq = line.indexOf('=')
    const key = line.slice(0, eq)
    const table = parseTable(line.slice(eq + 1))
    if (key === 'ru' || key === 'uk' || key === 'id' || key === 'ms') second[key] = table
    else latin.push([key as LatinClass, table])
  }
  model = { latin, ...second }
  return model
}

const HANGUL = /\p{Script=Hangul}/u
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u
const SCRIPT_PATTERNS = [
  ['th', /\p{Script=Thai}/gu],
  ['hi', /\p{Script=Devanagari}/gu],
  ['el', /\p{Script=Greek}/gu],
  ['he', /\p{Script=Hebrew}/gu],
  ['arab', /\p{Script=Arabic}/gu],
  ['cyrl', /\p{Script=Cyrillic}/gu],
  ['han', /\p{Script=Han}/gu],
  ['latn', /\p{Script=Latin}/gu],
] as const
const FA_CHARS = /[پچژگکی\u200c]/gu
const AR_CHARS = /[يكةىأإؤئ]/gu
const FA_WORDS = /(?:^|[\s،.؟!])(?:است|هست|نیست|چطور|امروز|این|آنها|برای|ولی|اگر|شما|همین)(?=$|[\s،.؟!])/gu
const AR_WORDS = /(?:^|[\s،.؟!])(?:في|من|على|إلى|عن|هذا|هذه|التي|الذي|ليس|كان|كل|لن|لم|هناك)(?=$|[\s،.؟!])/gu
const UK_CHARS = /[іїєґ]/gu
const RU_CHARS = /[ыэъё]/gu
const WORD = /[\p{L}\p{M}'’]+/gu
const LETTER = /\p{L}/u

function count(text: string, re: RegExp): number {
  re.lastIndex = 0
  let n = 0
  while (re.exec(text) !== null) n += 1
  return n
}

function features(lower: string): Set<string> {
  const words = lower.match(WORD) ?? []
  const set = new Set<string>(words)
  for (const word of words) {
    const chars = [...word]
    if (chars.length >= 4) set.add(`~${chars.slice(-3).join('')}`)
  }
  for (const ch of lower) if (ch.charCodeAt(0) > 127 && LETTER.test(ch)) set.add(`#${ch}`)
  return set
}

function vote(table: Table, feats: ReadonlySet<string>): number {
  let score = 0
  for (const feature of feats) score += table.get(feature) ?? 0
  return score
}

export interface Detection {
  readonly language: LanguageCode | undefined
  /** 首选与次选的分差（书写系统唯一的语言为 Infinity） */
  readonly margin: number
  /** 首选属于近亲组（id/ms、es/it、ru/uk、ar/fa）时，与对侧近亲的分差 */
  readonly kinGap?: number
}

/** 短句里易混的近亲语言对 */
export const KIN_OF: Readonly<Partial<Record<LanguageCode | 'idms', LanguageCode>>> = {
  id: 'ms',
  ms: 'id',
  es: 'it',
  it: 'es',
  ru: 'uk',
  uk: 'ru',
  ar: 'fa',
  fa: 'ar',
}
/** 近亲之间至少领先这么多分才算「已是目标语言」 */
export const KIN_MARGIN = 6

/**
 * 判别结果能否认定文本已是 language：须判为该语言且领先；
 * 目标属于近亲组时，与对侧近亲的分差还须达到 KIN_MARGIN，否则保守地视为不是（交给模型翻译）。
 */
export function isConfidentlyLanguage(detection: Detection, language: LanguageCode): boolean {
  if (detection.language !== language || detection.margin <= 0) return false
  return KIN_OF[language] === undefined || (detection.kinGap ?? 0) >= KIN_MARGIN
}

const MAX_SCAN = 600

/** 同步判别；分不出时 language 为 undefined */
export function detectLanguage(input: string): Detection {
  const text = input.slice(0, MAX_SCAN)
  if (HANGUL.test(text)) return { language: 'ko', margin: Infinity }
  if (KANA.test(text)) return { language: 'ja', margin: Infinity }
  let script = ''
  let best = 0
  for (const [name, re] of SCRIPT_PATTERNS) {
    const n = count(text, re)
    if (n > best) {
      best = n
      script = name
    }
  }
  switch (script) {
    case 'th':
    case 'hi':
    case 'el':
    case 'he':
      return { language: script, margin: Infinity }
    case 'arab': {
      const fa = count(text, FA_CHARS) * 3 + count(text, FA_WORDS) * 3
      const ar = count(text, AR_CHARS) * 3 + count(text, AR_WORDS) * 3
      const gap = Math.abs(fa - ar)
      return { language: fa > ar ? 'fa' : 'ar', margin: gap, kinGap: gap }
    }
    case 'cyrl': {
      const lower = text.toLowerCase()
      const m = loadModel()
      const feats = features(lower)
      const uk = count(lower, UK_CHARS) * 3 + vote(m.uk, feats)
      const ru = count(lower, RU_CHARS) * 3 + vote(m.ru, feats)
      return { language: uk > ru ? 'uk' : 'ru', margin: Math.abs(uk - ru), kinGap: Math.abs(uk - ru) }
    }
    case 'han': {
      const { simplified, traditional } = hanVariantCounts(text)
      return { language: traditional > simplified ? 'zh-TW' : 'zh-CN', margin: Math.abs(traditional - simplified) }
    }
    case 'latn': {
      const lower = text.toLowerCase()
      const feats = features(lower)
      const m = loadModel()
      let top: LatinClass | undefined
      let first = -Infinity
      let second = -Infinity
      let hit = false
      const scores = new Map<LatinClass, number>()
      for (const [language, table] of m.latin) {
        let score = 0
        for (const feature of feats) {
          const weight = table.get(feature)
          if (weight === undefined) continue
          hit = true
          score += weight
        }
        scores.set(language, score)
        if (score > first) {
          second = first
          first = score
          top = language
        } else if (score > second) second = score
      }
      if (!hit || top === undefined) return { language: undefined, margin: 0 }
      if (top === 'idms') {
        const ms = vote(m.ms, feats)
        const id = vote(m.id, feats)
        return { language: ms > id ? 'ms' : 'id', margin: first - second, kinGap: Math.abs(ms - id) }
      }
      const kin = KIN_OF[top]
      return {
        language: top,
        margin: first - second,
        ...(kin === undefined ? {} : { kinGap: first - (scores.get(kin) ?? -Infinity) }),
      }
    }
    default:
      return { language: undefined, margin: 0 }
  }
}

interface NativeDetector {
  detect(text: string): Promise<ReadonlyArray<{ detectedLanguage: string; confidence: number }>>
}
interface NativeDetectorFactory {
  availability?(): Promise<string>
  create(): Promise<NativeDetector>
}

let native: Promise<NativeDetector | undefined> | undefined

function nativeDetector(): Promise<NativeDetector | undefined> {
  native ??= (async () => {
    const factory = (globalThis as { LanguageDetector?: NativeDetectorFactory }).LanguageDetector
    if (factory === undefined) return undefined
    if ((await factory.availability?.()) !== 'available') return undefined
    return factory.create()
  })().catch(() => undefined)
  return native
}

const NATIVE_ALIASES: Readonly<Record<string, LanguageCode>> = {
  zh: 'zh-CN',
  'zh-Hans': 'zh-CN',
  'zh-Hant': 'zh-TW',
  'zh-TW': 'zh-TW',
  fil: 'tl',
  iw: 'he',
  in: 'id',
}

/** 渐进增强：原生检测器可信（≥0.7）时采用它；中文简繁仍以本地字表区分 */
export async function detectLanguageAsync(text: string): Promise<LanguageCode | undefined> {
  const local = detectLanguage(text)
  const detector = await nativeDetector()
  if (detector === undefined) return local.language
  try {
    const top = (await detector.detect(text.slice(0, MAX_SCAN)))[0]
    if (top === undefined || top.confidence < 0.7) return local.language
    const tag = top.detectedLanguage
    const mapped = NATIVE_ALIASES[tag] ?? (tag.split('-')[0] as LanguageCode)
    if (mapped === 'zh-CN' && (local.language === 'zh-CN' || local.language === 'zh-TW')) return local.language
    return mapped
  } catch {
    return local.language
  }
}
