import { predictVideoLanguage } from './video-language-model'

const languages = [
  'zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'pt',
  'ru', 'ar', 'vi', 'th', 'id', 'it', 'tr', 'pl', 'hi',
] as const

export type TargetLanguage = (typeof languages)[number]

export type SourceLanguage = 'auto' | TargetLanguage

export const TARGET_LANGUAGES: readonly TargetLanguage[] = languages

export function isTargetLanguage(value: unknown): value is TargetLanguage {
  return typeof value === 'string' && (TARGET_LANGUAGES as readonly string[]).includes(value)
}

export function isSourceLanguage(value: unknown): value is SourceLanguage {
  return value === 'auto' || isTargetLanguage(value)
}

export function detectTargetLanguage(text: string): TargetLanguage | undefined {
  const prediction = predictVideoLanguage(text)
  return isTargetLanguage(prediction) ? prediction : undefined
}

export const TARGET_LANGUAGE_NATIVE_LABEL: Readonly<Record<TargetLanguage, string>> = {
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  pt: 'Português',
  ru: 'Русский',
  ar: 'العربية',
  vi: 'Tiếng Việt',
  th: 'ไทย',
  id: 'Bahasa Indonesia',
  it: 'Italiano',
  tr: 'Türkçe',
  pl: 'Polski',
  hi: 'हिन्दी',
}

export const TARGET_LANGUAGE_PROMPT_NAME: Readonly<Record<TargetLanguage, string>> = {
  'zh-CN': 'Simplified Chinese',
  'zh-TW': 'Traditional Chinese (Taiwan)',
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  ru: 'Russian',
  ar: 'Arabic',
  vi: 'Vietnamese',
  th: 'Thai',
  id: 'Indonesian',
  it: 'Italian',
  tr: 'Turkish',
  pl: 'Polish',
  hi: 'Hindi',
}

export function sourceLanguageInstruction(source: SourceLanguage = 'auto'): string {
  if (source === 'auto') return ''
  return `The source language is ${TARGET_LANGUAGE_PROMPT_NAME[source]}. Interpret the source text in that language; do not infer a different source language from isolated borrowed words or technical identifiers.`
}

const HAN = /\p{Script=Han}/u
const KANA = /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/
const HANGUL = /[\uac00-\ud7af\u1100-\u11ff\ua960-\ua97f]/
/** Skip a request only when the detector positively identifies the requested target. */
export function looksLikeTargetLanguage(text: string, language: TargetLanguage): boolean {
  return detectTargetLanguage(text) === language
}

/** 分段拼接时相邻处是否不留空格。 */
export function joinsWithoutSpaces(language: TargetLanguage): boolean {
  return language === 'zh-CN' || language === 'zh-TW' || language === 'ja' || language === 'th'
}

const MAX_INPUT_DRAFT_LENGTH = 6000
const LATIN_SCRIPT = /\p{Script=Latin}/u
const LETTER_CHAR = /\p{L}/u

/**
 * 输入框草稿是否适合发起输入翻译。
 * 自动预览只跳过已识别为目标语的草稿。证据不足时保留为候选；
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
  switch (source) {
    case 'zh-CN':
    case 'zh-TW':
      return HAN.test(trimmed)
    case 'ja':
      return KANA.test(trimmed) || HAN.test(trimmed)
    case 'ko':
      return HANGUL.test(trimmed)
    case 'en':
    case 'es':
    case 'fr':
    case 'de':
    case 'pt':
    case 'vi':
    case 'id':
    case 'it':
    case 'tr':
    case 'pl':
      return LATIN_SCRIPT.test(trimmed)
    case 'ru':
      return /\p{Script=Cyrillic}/u.test(trimmed)
    case 'ar':
      return /\p{Script=Arabic}/u.test(trimmed)
    case 'th':
      return /\p{Script=Thai}/u.test(trimmed)
    case 'hi':
      return /\p{Script=Devanagari}/u.test(trimmed)
  }
}
