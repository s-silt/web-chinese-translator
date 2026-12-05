import { LANGUAGE_CATALOG, LANGUAGE_CODES, isLanguageCode, type LanguageCode } from './language-catalog'
import { detectLanguage, isConfidentlyLanguage, KIN_OF } from './language-detect'

export type TargetLanguage = LanguageCode

export type SourceLanguage = 'auto' | TargetLanguage

export const TARGET_LANGUAGES: readonly TargetLanguage[] = LANGUAGE_CODES

export function isTargetLanguage(value: unknown): value is TargetLanguage {
  return isLanguageCode(value)
}

export function isSourceLanguage(value: unknown): value is SourceLanguage {
  return value === 'auto' || isTargetLanguage(value)
}

export const TARGET_LANGUAGE_NATIVE_LABEL: Readonly<Record<TargetLanguage, string>> = Object.fromEntries(
  LANGUAGE_CODES.map((code) => [code, LANGUAGE_CATALOG[code].autonym]),
) as Record<TargetLanguage, string>

export const TARGET_LANGUAGE_PROMPT_NAME: Readonly<Record<TargetLanguage, string>> = Object.fromEntries(
  LANGUAGE_CODES.map((code) => [code, LANGUAGE_CATALOG[code].promptName]),
) as Record<TargetLanguage, string>

export function sourceLanguageInstruction(source: SourceLanguage = 'auto'): string {
  if (source === 'auto') return ''
  return `The source language is ${TARGET_LANGUAGE_PROMPT_NAME[source]}. Interpret the source text in that language; do not infer a different source language from isolated borrowed words or technical identifiers.`
}

const HAN = /\p{Script=Han}/u
const KANA = /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/
const HANGUL = /[\uac00-\ud7af\u1100-\u11ff\ua960-\ua97f]/
const NON_ASCII_LETTER = /(?=\p{L})[^ -~]/u
const NON_LATIN_LETTER = /(?=\p{L})\P{Script=Latin}/u
const SCRIPT_OF: Readonly<Partial<Record<TargetLanguage, RegExp>>> = {
  th: /\p{Script=Thai}/u,
  hi: /\p{Script=Devanagari}/u,
  el: /\p{Script=Greek}/u,
  he: /\p{Script=Hebrew}/u,
  ar: /\p{Script=Arabic}/u,
  fa: /\p{Script=Arabic}/u,
  ru: /\p{Script=Cyrillic}/u,
  uk: /\p{Script=Cyrillic}/u,
}
/** 判别器分差达到该值才据此判定同一书写系统内的语言 */
const CONFIDENT_MARGIN = 4

/**
 * 文本是否已经像目标语言：
 * - 中日韩、泰、印地、希腊、希伯来按本族文字；阿拉伯/波斯按专属字母，分不出时视为相同；
 * - 近亲组（俄/乌、印尼/马来、西/意）须领先对侧近亲 KIN_MARGIN 分，否则视为不像；
 * - 拉丁字母语言用判别器，分差足够才下结论；不够时 en 退回「全 ASCII」，其余视为不像（交给模型处理）。
 */
export function looksLikeTargetLanguage(text: string, language: TargetLanguage): boolean {
  const trimmed = text.trim()
  if (trimmed === '') return false
  switch (language) {
    case 'zh-CN':
    case 'zh-TW':
      return HAN.test(trimmed) && !KANA.test(trimmed)
    case 'ja':
      return KANA.test(trimmed)
    case 'ko':
      return HANGUL.test(trimmed)
  }
  const script = SCRIPT_OF[language]
  if (script !== undefined) {
    if (!script.test(trimmed)) return false
    if (language === 'th' || language === 'hi' || language === 'el' || language === 'he') return true
    const detected = detectLanguage(trimmed)
    // 俄/乌是近亲：分不清时交给模型；阿拉伯/波斯分不清时视为相同（字形近乎一致）
    if (KIN_OF[language] !== undefined) return isConfidentlyLanguage(detected, language)
    return detected.language === language || detected.margin < 2
  }
  if (NON_LATIN_LETTER.test(trimmed)) return false
  const detected = detectLanguage(trimmed)
  // 判为目标语言须领先（近亲组另看对侧分差）；判为其他语言要领先足够多，否则按字形兜底
  if (isConfidentlyLanguage(detected, language)) return true
  // 判为目标但近亲分差不够、或目标本身属近亲组：保守地视为不是，交给模型
  if (detected.language === language || KIN_OF[language] !== undefined) return false
  if (detected.language !== undefined && detected.margin >= CONFIDENT_MARGIN) return false
  return language === 'en' && !NON_ASCII_LETTER.test(trimmed)
}

/** 分段拼接时相邻处是否不留空格。 */
export function joinsWithoutSpaces(language: TargetLanguage): boolean {
  return LANGUAGE_CATALOG[language].tight
}

const MAX_INPUT_DRAFT_LENGTH = 6000
const LETTER_CHAR = /\p{L}/u
const SOURCE_SCRIPT: Readonly<Partial<Record<TargetLanguage, RegExp>>> = {
  'zh-CN': /\p{Script=Han}/u,
  'zh-TW': /\p{Script=Han}/u,
  ja: /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f\p{Script=Han}]/u,
  ko: HANGUL,
  ...SCRIPT_OF,
}
const LATIN_SCRIPT = /\p{Script=Latin}/u

/**
 * 输入框草稿是否适合发起输入翻译。
 * 自动检测时草稿「像目标语言」就跳过；拉丁字母语言之间靠判别器区分，分不清时仍交给模型。
 * 用户手动触发（manual）时不做这一步，交给模型处理。
 */
export function isCandidateDraft(
  value: string,
  source: SourceLanguage = 'auto',
  target: TargetLanguage = 'en',
  manual = false,
): boolean {
  const trimmed = value.trim()
  if (trimmed === '' || value.length > MAX_INPUT_DRAFT_LENGTH) return false
  if (!LETTER_CHAR.test(trimmed)) return false
  if (source === 'auto') {
    return manual || !looksLikeTargetLanguage(trimmed, target)
  }
  if (source === target) return false
  return (SOURCE_SCRIPT[source] ?? LATIN_SCRIPT).test(trimmed)
}
